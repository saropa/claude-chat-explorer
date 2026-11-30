// Generates l10n/bundle.l10n.json (the English source bundle of every vscode.l10n.t string) from src/.
// Run through "npm run l10n:extract", which compiles first because the string tables are read from out/.
// The TypeScript 7 package in this repo has no parser API and no new dependency is wanted, so this file holds a
// small tokenizer. scripts/checks/check_l10n.js reuses extract() so the generator and the check cannot disagree.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
// Same override the other checks honor, so a build into another folder can be inspected.
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const BUNDLE_DIR = './l10n'; // the value of the "l10n" field in package.json
const BUNDLE_FILE = path.join(ROOT, 'l10n', 'bundle.l10n.json');

// Calls such as vscode.l10n.t(m) pass a variable, which no source scan can read. Each such site is listed here with
// the table of English strings it forwards. A site not listed fails the extraction instead of being skipped silently.
// `sites` is how many calls in that file forward that variable name (1 unless stated).
// `code` pins the whole source line of the forwarding call: renaming its helper, or feeding it another table, changes
// the line and fails the extraction until the entry is reviewed. `helper` is the name the line binds the translator to
// (omitted when the translator is anonymous); calls to it are guarded like calls to tr().
const FORWARDERS = [
  { file: 'activity.ts', arg: 'm', module: 'activityIdle.js', table: 'IDLE_STRINGS', helper: 'tr',
    code: 'const tr = (m: string, ...a: Array<string | number>): string => vscode.l10n.t(m, ...a);' },
  { file: 'digestRun.ts', arg: 'm', module: 'digestMd.js', table: 'DRIFT_STRINGS',
    code: 'const driftText = (): DriftText => driftTextWith((m, ...a) => vscode.l10n.t(m, ...a));' },
  { file: 'digestRun.ts', arg: 'v', module: 'webviewDigest.js', table: 'DIGEST_TEXT',
    code: 'export const digestTextL10n = (): DigestTextTable => Object.fromEntries(Object.entries(DIGEST_TEXT).map(([k, v]) => [k, vscode.l10n.t(v)])) as DigestTextTable;' },
  // The shared translator: it forwards entries of the strings*.ts tables, which are discovered, so it names no table.
  { file: 'l10nHost.ts', arg: 'message', helper: 'hostTr',
    code: 'export const hostTr: Tr = (message, ...args) => vscode.l10n.t(message, ...args);' },
];

// The type that marks a value as an injected translator (src/digestMd.ts). Anything declared with it must use a
// guarded name, otherwise its calls would not be checked.
const TRANSLATOR_TYPE = 'DriftTr';

// The only lines allowed to pass a translator a variable: each holds an entry of a bundled table (a header tip or sort
// label, the Project status title, a command title fallback, a speed label, a worktree badge). The whole line is pinned, so an edit needs a new review.
const VARIABLE_SITES = [
  ["activity.ts", "return { label: hostTr(label), description: ms === now ? vscode.l10n.t('{0} ms  (current)', ms) : vscode.l10n.t('{0} ms', ms), ms };"],
  ["chatWork.ts", "return tr(text, x.branch || x.name, localTime(x.at, tr));"],
  ["digestRun.ts", "return typeof title === 'string' && !title.startsWith('%') ? title : hostTr(fallback);"],
  ["headerCommands.ts", "items.push({ label: hostTr(group), kind: vscode.QuickPickItemKind.Separator });"],
  ["headerCommands.ts", "for (const [what, ex] of rows) { items.push({ label: ex, description: hostTr(what), query: ex }); }"],
  ["headerCommands.ts", "const items = SORT_LIST.map(([key, label]) => ({ label: hostTr(label), description: key === cur ? vscode.l10n.t('current') : '', picked: key === cur, key }));"],
  ["openWork.ts", "const panel = vscode.window.createWebviewPanel(PANEL_TYPE, hostTr(OW_TITLE), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });"],
];

// Names of injected translators: tr, the plain English stand-in fillPlain, and every helper a forwarder declares.
// A string literal passed to one would never reach the bundle, so it is rejected.
const ALIASES = [...new Set(['tr', 'fillPlain', ...FORWARDERS.map((f) => f.helper).filter(Boolean)])];

// A "(" after one of these words opens a statement head, so a "/" after its ")" starts a regular expression.
const HEAD_WORDS = new Set(['if', 'while', 'for', 'with']);

// Modules that hold only string tables (stringsSidebar.ts, ...): every "export const NAME_STRINGS" in them is bundled.
// Discovering them by file name means parallel work never has to edit a shared registry.
const TABLE_FILE = /^strings[A-Z]\w*\.ts$/;

// Helpers that translate a whole table. Their first argument must be a bundled table, or its text would stay English.
const TABLE_HELPERS = ['localize', 'localizeHtml'];
// The files that define and loop over those helpers pass a table held in a variable.
const HELPER_HOMES = new Set(['l10nTable.ts', 'pageStrings.ts']);

/** The table names FORWARDERS lists; extract() adds the ones the strings modules declare. */
const forwarderTables = () => new Set(FORWARDERS.map((f) => f.table).filter(Boolean));


// An identifier or number at a given position (sticky: no substring copy and no length limit).
const WORD = /[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*|\d[\w.]*/y;

// Files the compiler would build; a narrower list would drop the strings of a .tsx or .mts file without a word.
const SOURCE_EXT = /\.([mc]?ts|tsx)$/;

// Members of vscode.l10n. Any other use of the name (destructured, imported alone, stored in a variable) hides calls.
const L10N_MEMBERS = new Set(['t', 'bundle', 'uri']);

// After one of these words a "/" starts a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'delete', 'void', 'throw', 'new', 'in', 'of', 'instanceof', 'yield', 'await', 'else', 'do']);

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** Decodes the escape that starts at src[i] (a backslash) and returns [text, index after it]. */
function unescapeAt(src, i) {
  const c = src[i + 1];
  // Backslash before a line break is a line continuation and adds no text.
  if (c === '\r' && src[i + 2] === '\n') { return ['', i + 3]; }
  if (c === '\n' || c === '\r') { return ['', i + 2]; }
  const hex = /^(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2}))/.exec(src.slice(i + 1, i + 12));
  if (hex) { return [String.fromCodePoint(parseInt(hex[1] || hex[2] || hex[3], 16)), i + 1 + hex[0].length]; }
  // Any other character stands for itself (quotes, backslash, and the regex-like escapes inside String.raw blocks).
  return [Object.prototype.hasOwnProperty.call(ESCAPES, c) ? ESCAPES[c] : c, i + 2];
}

/** Index just past the regular expression starting at src[i], or -1 when no closing "/" is on the same line. */
function regexEnd(src, i) {
  let inClass = false;
  for (let j = i + 1; j < src.length && src[j] !== '\n'; j++) {
    if (src[j] === '\\') { j++; } // an escaped character never closes anything
    else if (src[j] === '[') { inClass = true; } // "/" inside a character class is literal
    else if (src[j] === ']') { inClass = false; }
    else if (src[j] === '/' && !inClass) { return j + 1; }
  }
  return -1;
}

/**
 * Splits TypeScript source into the tokens the extractor needs: words, strings, templates and single punctuation
 * characters, with comments and regular expressions removed from consideration. A template without substitutions is
 * a string; one with substitutions is bracketed by two "tpl" tokens so the code inside it is still scanned.
 * An unterminated string or template throws, so a tokenizer mistake is loud instead of losing strings.
 */
function tokenize(src, name) {
  const out = [];
  const braces = []; // one entry per open "{": true when it is a template "${", so its "}" resumes the template
  const parens = []; // one entry per open "(": true when it opens an if/while/for/with head
  // Source ranges of comments, kept for the cross-check: only a real comment may hide a visible l10n.t(.
  out.comments = [];
  let i = 0;
  let line = 1;
  let start = 0; // source offset of the token being read
  const push = (t, v) => out.push({ t, v, line, at: start });
  const fail = (what) => { throw new Error(`${name}:${line}: ${what}`); };

  // True when the "/" about to be read starts a regular expression: division only ever follows a value.
  const regexAllowed = () => {
    const prev = out[out.length - 1];
    const before = out[out.length - 2];
    if (!prev) { return true; }
    // "${" opens an expression; a closing backtick ends a value.
    if (prev.t === 'tpl') { return prev.v === '${'; }
    // A keyword spelled as a property name (a.in / 2) is a value, not the keyword.
    if (prev.t === 'id') { return BEFORE_REGEX.has(prev.v) && !(before && before.t === 'p' && before.v === '.'); }
    if (prev.t !== 'p') { return false; }
    // Postfix "++" / "--" leave a value behind.
    if ((prev.v === '+' || prev.v === '-') && before && before.t === 'p' && before.v === prev.v) { return false; }
    // So does the non-null "!" after a value; a "!" after anything else is a negation.
    if (prev.v === '!' && before && (before.t === 'id' ? !BEFORE_REGEX.has(before.v) : before.t === 'p' && /^[)\]]$/.test(before.v))) { return false; }
    // ")" ends a value, except the one closing a statement head: "if (x) /re/.test(s)" starts a regex.
    if (prev.v === ')') { return prev.head === true; }
    // "}" counts as a block end: an object literal is never divided, a regex statement after a block does occur.
    return prev.v !== ']';
  };

  // True when the "(" about to be pushed opens a statement head. A member spelled like the keyword (a.if(x)) is a call.
  const opensHead = () => {
    let k = out.length - 1;
    // "for await (" puts a second word between the keyword and the "(".
    if (out[k] && out[k].t === 'id' && out[k].v === 'await' && out[k - 1] && out[k - 1].v === 'for') { k--; }
    const word = out[k];
    const dot = out[k - 1];
    return !!word && word.t === 'id' && HEAD_WORDS.has(word.v) && !(dot && dot.t === 'p' && dot.v === '.');
  };

  // Reads template text from i up to the closing backtick or the next "${".
  const template = (isStart) => {
    let text = '';
    while (i < src.length) {
      if (src[i] === '`') {
        i++;
        // A template with no substitution is a plain string for l10n purposes.
        push(isStart ? 'str' : 'tpl', isStart ? text : '`');
        return;
      }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        // Pushed for every substitution, so a "/" right after it is read as the start of a regex.
        push('tpl', '${');
        braces.push(true);
        return;
      }
      if (src[i] === '\\') {
        const [s, next] = unescapeAt(src, i);
        line += src.slice(i, next).split('\n').length - 1;
        text += s;
        i = next;
        continue;
      }
      if (src[i] === '\n') { line++; }
      // CRLF checkouts must not put "\r" into a bundle key.
      if (src[i] !== '\r') { text += src[i]; }
      i++;
    }
    fail('unterminated template literal');
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    start = i;
    // Line comment: skip to the end of the line.
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') { i++; } out.comments.push([start, i]); continue; }
    // Block comment: skip, still counting lines for error messages.
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) { fail('unterminated comment'); }
      line += src.slice(i, end).split('\n').length - 1;
      i = end + 2;
      out.comments.push([start, i]);
      continue;
    }
    if (c === '\'' || c === '"') {
      let text = '';
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\n') { fail('unterminated string'); }
        if (src[i] === '\\') {
          const [s, next] = unescapeAt(src, i);
          // A line continuation spans a line break; keeps error and call-site line numbers right.
          line += src.slice(i, next).split('\n').length - 1;
          text += s;
          i = next;
          continue;
        }
        text += src[i++];
      }
      // Reaching the end of the file means the quote never closed.
      if (i >= src.length) { fail('unterminated string'); }
      i++;
      push('str', text);
      continue;
    }
    if (c === '`') { i++; template(true); continue; }
    if (c === '/') {
      const end = regexAllowed() ? regexEnd(src, i) : -1;
      if (end > 0) {
        i = end;
        // Flags belong to the literal; left as a word they could read as a keyword.
        while (i < src.length && /[a-z]/.test(src[i])) { i++; }
        push('re', '');
        continue;
      }
    }
    WORD.lastIndex = i;
    const word = WORD.exec(src);
    if (word) { push('id', word[0]); i += word[0].length; continue; }
    if (c === '{') { braces.push(false); }
    // A "}" that closes a template substitution returns to template text instead of being a token.
    if (c === '}') {
      // Unbalanced braces mean something was misread (usually a quote inside an unrecognized regex), so stop.
      if (!braces.length) { fail('unmatched "}"'); }
      if (braces.pop()) { i++; template(false); continue; }
    }
    // Decided before the "(" is pushed, because the test reads the tokens in front of it.
    if (c === '(') { parens.push(opensHead()); }
    push('p', c);
    // Carry what the matching "(" opened to its ")", for regexAllowed.
    if (c === ')') { out[out.length - 1].head = parens.pop() === true; }
    i++;
  }
  if (braces.length) { fail('unclosed "{" or template substitution at end of file'); }
  return out;
}

/** Every TypeScript file under `dir`, as paths relative to it, in a stable order. */
function sourceFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { return sourceFiles(full, base); }
    return SOURCE_EXT.test(e.name) ? [path.relative(base, full).replace(/\\/g, '/')] : [];
  }).sort();
}

/**
 * Checks the first argument of an injected translator call (tokens from `from`, just after its "(").
 * The only accepted form is an entry of a listed table (TABLE.key or TABLE[key]), possibly chosen by a ternary or a
 * "||" / "??" fallback. Everything else is rejected whatever it is called, so a new table or variable cannot slip
 * through by being named differently. Returns why the argument is rejected, or ''.
 */
function aliasProblem(tk, from, tables) {
  const isP = (x, re) => !!x && x.t === 'p' && re.test(x.v);
  // The argument ends at the call's own ")" or at the comma after it.
  const arg = [];
  for (let j = from, depth = 0; j < tk.length; j++) {
    if (isP(tk[j], /^[([{]$/)) { depth++; }
    else if (isP(tk[j], /^[)\]}]$/)) { if (!depth--) { break; } }
    else if (isP(tk[j], /^,$/) && !depth) { break; }
    arg.push(tk[j]);
  }
  // Index of the bracket closing the one at `open`.
  const closing = (e, open) => {
    for (let j = open, depth = 0; j < e.length; j++) {
      if (isP(e[j], /^[([{]$/)) { depth++; } else if (isP(e[j], /^[)\]}]$/) && !--depth) { return j; }
    }
    return -1;
  };
  const why = (e) => {
    let depth = 0;
    let question = -1;
    let fallback = -1;
    let open = 0; // ternaries nested inside the first branch
    for (let j = 0; j < e.length; j++) {
      if (isP(e[j], /^[([{]$/)) { depth++; continue; }
      if (isP(e[j], /^[)\]}]$/)) { depth--; continue; }
      if (depth) { continue; }
      // "??" and "||" arrive as two punctuation tokens.
      if (isP(e[j], /^[?|]$/) && isP(e[j + 1], /^[?|]$/) && e[j].v === e[j + 1].v) {
        if (question < 0 && fallback < 0) { fallback = j; }
        j++;
        continue;
      }
      // "?." is member access, not a ternary.
      if (isP(e[j], /^\?$/) && !isP(e[j + 1], /^\.$/)) { if (question < 0) { question = j; } else { open++; } continue; }
      // The ":" of the outermost ternary splits the two results; the condition itself is not translated text.
      if (isP(e[j], /^:$/) && question >= 0) {
        if (open) { open--; continue; }
        return why(e.slice(question + 1, j)) || why(e.slice(j + 1));
      }
    }
    if (fallback >= 0) { return why(e.slice(0, fallback)) || why(e.slice(fallback + 2)); }
    // A literal that is the whole text, or part of a concatenation.
    if (e.some((x, j) => (x.t === 'str' || x.t === 'tpl') && (e.length === 1 || j === 0 || isP(e[j - 1], /^\+$/) || isP(e[j + 1], /^\+$/)))) { return 'string literal'; }
    if (isP(e[0], /^\($/) && closing(e, 0) === e.length - 1) { return why(e.slice(1, -1)); }
    // Only TABLE.key and TABLE[...] remain acceptable.
    const member = e.length === 3 && isP(e[1], /^\.$/) && e[2].t === 'id';
    const index = isP(e[1], /^\[$/) && closing(e, 1) === e.length - 1;
    if (e[0] && e[0].t === 'id' && (member || index)) { return tables.has(e[0].v) ? '' : `unlisted table ${e[0].v}`; }
    return 'something other than an entry of a listed table';
  };
  return why(arg);
}

/**
 * Scans one source file (`file` relative to src/): adds literal keys to `keys`, counts forwarder sites in `used`
 * and appends to `errors`. Returns the number of l10n.t sites.
 */
function scanSource(file, src, { keys, errors, used, tables = forwarderTables() }) {
  const tk = tokenize(src, `src/${file}`);
  const lines = src.split('\n');
  const sites = new Set(); // source offsets of the "l10n" word of every l10n.t the tokenizer saw
  let calls = 0;
  // True when tokens from `at` spell out the given words and punctuation.
  const is = (at, ...want) => want.every((w, n) => tk[at + n] && tk[at + n].t !== 'str' && tk[at + n].v === w);
  for (let i = 0; i < tk.length; i++) {
    const where = `src/${file}:${tk[i].line}`;
    if (tk[i].t !== 'id') { continue; }
    // A parameter or variable typed as a translator under an unguarded name would take unchecked calls.
    const typed = is(i + 1, ':', TRANSLATOR_TYPE) || is(i + 1, '?', ':', TRANSLATOR_TYPE);
    if (typed && !ALIASES.includes(tk[i].v)) {
      errors.push(`${where}: translator "${tk[i].v}" is not a guarded name (${ALIASES.join(', ')}); rename it or list it as a forwarder helper`);
    }
    if (ALIASES.includes(tk[i].v)) {
      if (is(i + 1, '(')) {
        const why = aliasProblem(tk, i + 2, tables);
        // The helper homes loop over a table, and the pinned sites hold table entries; literals stay rejected everywhere.
        const variable = why === 'something other than an entry of a listed table'
          && (HELPER_HOMES.has(file) || VARIABLE_SITES.some(([f, code]) => f === file && lines[tk[i].line - 1].trim() === code));
        if (why && !variable) { errors.push(`${where}: ${why} passed to ${tk[i].v}(); call vscode.l10n.t directly, or put the text in a strings*.ts or listed table`); }
      }
      // "x = tr" gives the translator a second, unguarded name. A default value of a translator parameter does not.
      const copied = tk[i - 1] && tk[i - 1].v === '=' && tk[i - 2] && !/^[=!<>]$/.test(tk[i - 2].v) && tk[i - 2].v !== TRANSLATOR_TYPE && tk[i - 2].v !== 'Tr'; // DriftTr is an alias of Tr
      if (copied && !is(i + 1, '(') && !is(i + 1, '=') && !is(i + 1, '.')) { errors.push(`${where}: translator ${tk[i].v} copied to another name, which would not be guarded`); }
    }
    if (TABLE_HELPERS.includes(tk[i].v) && is(i + 1, '(') && !HELPER_HOMES.has(file)) {
      const first = tk[i + 2];
      // Only a table named outright can be checked; an inline object or another variable would never reach the bundle.
      if (!(first && first.t === 'id' && tables.has(first.v) && (is(i + 3, ',') || is(i + 3, ')')))) {
        errors.push(`${where}: ${tk[i].v}() needs a table of a strings*.ts module (or one listed in FORWARDERS) as its first argument`);
      }
    }
    if (tk[i].v !== 'l10n') { continue; }
    // Anything but l10n.t / .bundle / .uri could carry calls under another name, out of reach of this scan.
    if (!(is(i + 1, '.') && tk[i + 2] && L10N_MEMBERS.has(tk[i + 2].v))) {
      errors.push(`${where}: "l10n" used other than as vscode.l10n.t, .bundle or .uri`);
      continue;
    }
    if (tk[i + 2].v !== 't') { continue; }
    sites.add(tk[i].at);
    // l10n.t handed around as a value would carry strings this scan never sees.
    if (!is(i + 3, '(')) { errors.push(`${where}: l10n.t used without being called`); continue; }
    calls++;
    const arg = tk[i + 4];
    const whole = is(i + 5, ',') || is(i + 5, ')'); // the argument is one token, not 'a' + b
    // The normal case: the English text is written at the call.
    if (arg && arg.t === 'str' && whole) { keys.add(arg.v); continue; }
    const fwd = arg && arg.t === 'id' && whole ? FORWARDERS.find((f) => f.file === file && f.arg === arg.v) : undefined;
    if (fwd) {
      used.set(fwd, (used.get(fwd) || 0) + 1);
      // The pinned line is what ties this call to its helper name and table.
      if (lines[tk[i].line - 1].trim() !== fwd.code) { errors.push(`${where}: forwarder line for ${fwd.table || 'the strings modules'} changed; review its FORWARDERS entry (helper, table, code)`); }
      continue;
    }
    errors.push(`${where}: l10n.t argument is not a string literal and is not a listed forwarder`);
  }
  // Cross-check of the tokenizer: every visible l10n.t( must be a site it saw or sit inside a comment it read. Without
  // it a misread could swallow a call and the bundle would just be shorter. Each occurrence is judged by its own
  // offset, so a comment marker inside a string earlier on the line hides nothing.
  for (const m of src.matchAll(/\bl10n\.t\(/g)) {
    if (sites.has(m.index) || tk.comments.some(([from, to]) => m.index >= from && m.index < to)) { continue; }
    errors.push(`src/${file}:${src.slice(0, m.index).split('\n').length}: l10n.t( is in the text but the tokenizer did not see the call`);
  }
  return calls;
}

/** A forwarder whose pinned line binds a translator name must declare that name, so its calls are guarded. */
function forwarderProblems(list) {
  return list.flatMap((f) => {
    if (!f.code) { return [`forwarder for ${f.table} has no pinned "code" line`]; }
    const bound = /\b(?:const|let|var)\s+(\w+)\s*=\s*\([^()]*\)\s*(?::[^=()]+)?=>\s*vscode\.l10n\.t\(/.exec(f.code);
    return bound && bound[1] !== f.helper ? [`forwarder for ${f.table} binds "${bound[1]}" but declares helper "${f.helper}"`] : [];
  });
}

/**
 * Why the compiled table modules cannot be trusted: each must exist and be no older than its source. Only these
 * modules are read from the build output, so a stale one would put old wording into the bundle or the comparison.
 */
function buildProblems(src = SRC, out = OUT) {
  const modules = FORWARDERS.map((f) => f.module).filter(Boolean);
  // The strings*.ts modules are read from the build output as well.
  const strings = fs.existsSync(src) ? sourceFiles(src).filter((n) => TABLE_FILE.test(n)).map((n) => n.replace(/\.ts$/, '.js')) : [];
  return [...new Set([...modules, ...strings])].flatMap((name) => {
    const built = path.join(out, name);
    const source = path.join(src, name.replace(/\.js$/, '.ts'));
    if (!fs.existsSync(built)) { return [`build output missing: ${built}; run "npm run compile" first`]; }
    // A missing source is left to the forwarder checks, which name the table that cannot be found.
    if (fs.existsSync(source) && fs.statSync(source).mtimeMs > fs.statSync(built).mtimeMs) {
      return [`build output stale: ${built} is older than ${source}; run "npm run compile" first`];
    }
    return [];
  });
}

/**
 * The table names a strings*.ts module declares. Only "export const NAME_STRINGS" may be exported, so nothing in such a
 * module can be missed or be mistaken for text.
 */
function declaredTables(file, src, errors) {
  const tk = tokenize(src, `src/${file}`);
  const names = [];
  for (let i = 0; i < tk.length; i++) {
    if (tk[i].t !== 'id' || tk[i].v !== 'export') { continue; }
    const kind = tk[i + 1], name = tk[i + 2];
    if (kind && kind.v === 'const' && name && /^[A-Z][A-Z0-9_]*_STRINGS$/.test(name.v)) { names.push(name.v); continue; }
    errors.push(`src/${file}:${tk[i].line}: a strings module may only export "const NAME_STRINGS" tables`);
  }
  return names;
}

/** Adds the values of a compiled strings module to `keys`. `declared` are the table names its source exports. */
function readTables(file, mod, declared, keys, errors) {
  for (const name of declared) {
    const table = mod[name];
    // Declared in the source but absent from out/: the build is stale.
    if (!table || typeof table !== 'object') { errors.push(`${name} of src/${file} is not in the compiled module; compile first`); continue; }
    for (const [k, v] of Object.entries(table)) {
      if (typeof v === 'string') { keys.add(v); } else { errors.push(`${name}.${k} is not a string`); }
    }
  }
}

/**
 * Collects the strings of every l10n.t call plus the forwarded tables and the strings*.ts modules.
 * Returns { bundle: key -> English (keys sorted), calls: number of l10n.t sites, errors: why the bundle would be
 * incomplete, unbuilt: true when the build output is missing or stale and nothing else was judged }.
 */
function extract() {
  // Checked first and alone: with old or absent tables every later difference would be noise.
  const stale = buildProblems();
  if (stale.length) { return { bundle: {}, calls: 0, errors: stale, unbuilt: true }; }
  const keys = new Set();
  const errors = forwarderProblems(FORWARDERS);
  const used = new Map(FORWARDERS.map((f) => [f, 0]));
  let calls = 0;
  const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
  const files = sourceFiles(SRC);
  // Table names come first: scanning any file needs to know which tables are bundled.
  const modules = files.filter((n) => TABLE_FILE.test(n)).map((file) => ({ file, declared: declaredTables(file, read(file), errors) }));
  const tables = forwarderTables();
  for (const m of modules) { m.declared.forEach((n) => tables.add(n)); }
  for (const file of files) {
    calls += scanSource(file, read(file), { keys, errors, used, tables });
  }
  for (const m of modules) {
    const compiled = path.join(OUT, m.file.replace(/\.ts$/, '.js'));
    if (!fs.existsSync(compiled)) { errors.push(`${compiled} not found; compile first`); continue; }
    readTables(m.file, require(compiled), m.declared, keys, errors);
  }
  for (const [f, n] of used) {
    // An exact count per entry: fewer means the entry is stale, more means a second table may be going unread.
    const want = f.sites || 1;
    if (n !== want) { errors.push(`forwarder src/${f.file} l10n.t(${f.arg}) for ${f.table || 'the strings modules'}: expected ${want} site(s), found ${n}`); }
    // The shared translator has no table of its own; its text comes from the strings modules below.
    if (!f.table) { continue; }
    const mod = path.join(OUT, f.module);
    const table = fs.existsSync(mod) ? require(mod)[f.table] : undefined;
    if (!table) { errors.push(`${f.table} not found in ${mod}; compile first`); continue; }
    for (const [k, v] of Object.entries(table)) {
      if (typeof v === 'string') { keys.add(v); } else { errors.push(`${f.table}.${k} is not a string`); }
    }
  }
  // For vscode.l10n.t("text") the key is the English text itself.
  const bundle = Object.fromEntries([...keys].sort().map((k) => [k, k]));
  return { bundle, calls, errors, tableModules: modules.length, unbuilt: false };
}

/** The bundle file text: the one serialization the generator writes and the check compares against. */
const render = (bundle) => JSON.stringify(bundle, null, 2) + '\n';

module.exports = { ROOT, BUNDLE_DIR, BUNDLE_FILE, FORWARDERS, extract, render, tokenize, scanSource, forwarderProblems, buildProblems, declaredTables, readTables };

// Run directly: write the bundle, unless the extraction is incomplete.
if (require.main === module) {
  const { bundle, calls, errors, tableModules } = extract();
  if (errors.length) {
    console.error('l10n extraction FAILED:\n - ' + errors.join('\n - '));
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(BUNDLE_FILE), { recursive: true });
  fs.writeFileSync(BUNDLE_FILE, render(bundle));
  console.log(`Wrote ${path.relative(ROOT, BUNDLE_FILE)}: ${Object.keys(bundle).length} strings from ${calls} l10n.t sites, ${forwarderTables().size} listed tables and ${tableModules} strings modules.`);
}
