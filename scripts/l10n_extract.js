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
const FORWARDERS = [
  { file: 'activity.ts', arg: 'm', module: 'activityIdle.js', table: 'IDLE_STRINGS' },
  { file: 'digestRun.ts', arg: 'm', module: 'digestMd.js', table: 'DRIFT_STRINGS' },
  { file: 'digestRun.ts', arg: 'v', module: 'webviewDigest.js', table: 'DIGEST_TEXT' },
  // The shared translator (hostTr): it forwards entries of the strings*.ts tables, which are discovered below, so it names
  // no table of its own and a new table needs no entry here.
  { file: 'l10nHost.ts', arg: 'message' },
  // Two calls: with and without placeholder values.
  { file: 'ratePromptUi.ts', arg: 'message', module: 'ratePrompt.js', table: 'RATE_STRINGS', sites: 2 },
];

// Names given to injected translators. A string literal passed to one would never reach the bundle, so it is rejected.
const ALIASES = ['tr', 'hostTr'];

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
  let i = 0;
  let line = 1;
  const push = (t, v) => out.push({ t, v, line });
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
    // "}" counts as a block end: an object literal is never divided, a regex statement after a block does occur.
    return !/^[)\]]$/.test(prev.v);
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
    // Line comment: skip to the end of the line.
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') { i++; } continue; }
    // Block comment: skip, still counting lines for error messages.
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) { fail('unterminated comment'); }
      line += src.slice(i, end).split('\n').length - 1;
      i = end + 2;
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
    push('p', c);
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
 * Such a call must forward an entry of a listed table; returns why it does not, or ''.
 */
function aliasProblem(tk, from, tables) {
  const punct = (n, re) => !!tk[n] && tk[n].t === 'p' && re.test(tk[n].v);
  let depth = 0;
  for (let j = from; j < tk.length; j++) {
    const { t, v } = tk[j];
    if (punct(j, /^[([{]$/)) { depth++; }
    // The call's own ")" or the comma after the first argument ends the scan.
    else if (punct(j, /^[)\]}]$/)) { if (!depth--) { break; } }
    else if (punct(j, /^,$/) && !depth) { break; }
    // A literal is the text being translated when it starts the argument, is a ternary or fallback result, or is
    // concatenated. A literal used otherwise (kind === 'self', table['key']) is not.
    else if ((t === 'str' || t === 'tpl') && (j === from || punct(j - 1, /^[?:+|]$/) || punct(j + 1, /^\+$/))) { return 'string literal'; }
    // A table that no FORWARDERS entry reads would never reach the bundle.
    else if (t === 'id' && /^[A-Z][A-Z0-9_]*_(STRINGS|TEXT)$/.test(v) && !tables.has(v)) { return `unlisted table ${v}`; }
  }
  return '';
}

/**
 * Scans one source file (`file` relative to src/): adds literal keys to `keys`, counts forwarder sites in `used`
 * and appends to `errors`. Returns the number of l10n.t sites.
 */
function scanSource(file, src, { keys, errors, used, tables = forwarderTables() }) {
  const tk = tokenize(src, `src/${file}`);
  const siteLines = new Set();
  let calls = 0;
  // True when tokens from `at` spell out the given words and punctuation.
  const is = (at, ...want) => want.every((w, n) => tk[at + n] && tk[at + n].t !== 'str' && tk[at + n].v === w);
  for (let i = 0; i < tk.length; i++) {
    const where = `src/${file}:${tk[i].line}`;
    if (tk[i].t !== 'id') { continue; }
    if (ALIASES.includes(tk[i].v) && is(i + 1, '(')) {
      const why = aliasProblem(tk, i + 2, tables);
      if (why) { errors.push(`${where}: ${why} passed to ${tk[i].v}(); call vscode.l10n.t directly or put the text in a strings*.ts table`); }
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
    siteLines.add(tk[i].line);
    // l10n.t handed around as a value would carry strings this scan never sees.
    if (!is(i + 3, '(')) { errors.push(`${where}: l10n.t used without being called`); continue; }
    calls++;
    const arg = tk[i + 4];
    const whole = is(i + 5, ',') || is(i + 5, ')'); // the argument is one token, not 'a' + b
    // The normal case: the English text is written at the call.
    if (arg && arg.t === 'str' && whole) { keys.add(arg.v); continue; }
    const fwd = arg && arg.t === 'id' && whole ? FORWARDERS.find((f) => f.file === file && f.arg === arg.v) : undefined;
    if (fwd) { used.set(fwd, (used.get(fwd) || 0) + 1); continue; }
    errors.push(`${where}: l10n.t argument is not a string literal and is not a listed forwarder`);
  }
  // Cross-check of the tokenizer: a line that visibly calls l10n.t must have produced a site. Without it a misread
  // regex or quote could swallow a call and the bundle would just be shorter. Comment text is not counted.
  src.split('\n').forEach((text, n) => {
    const at = text.search(/\bl10n\.t\(/);
    if (at < 0 || /^\s*(\/\/|\/\*|\*)/.test(text) || /(^|\s)\/[/*]/.test(text.slice(0, at))) { return; }
    if (!siteLines.has(n + 1)) { errors.push(`src/${file}:${n + 1}: l10n.t( is in the text but the tokenizer did not see the call`); }
  });
  return calls;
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
 * Returns { bundle: key -> English (keys sorted), calls: number of l10n.t sites, errors: why the bundle would be incomplete }.
 */
function extract() {
  const keys = new Set();
  const errors = [];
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
  return { bundle, calls, errors, tableModules: modules.length };
}

/** The bundle file text: the one serialization the generator writes and the check compares against. */
const render = (bundle) => JSON.stringify(bundle, null, 2) + '\n';

module.exports = { ROOT, BUNDLE_DIR, BUNDLE_FILE, extract, render, tokenize, scanSource, declaredTables, readTables };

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
