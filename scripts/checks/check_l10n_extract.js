// Fails when the bundle extractor misreads TypeScript, stops rejecting a form that hides strings, when the host's
// translated tables stop reading as the English source with no translation loaded, or when a guard around the wiring
// (manifest keys, ignore patterns, locale parity, build freshness) stops working.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');
const { FORWARDERS, scanSource, tokenize, forwarderProblems, buildProblems } = require('../l10n_extract');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Scans a source snippet; a tokenizer throw is reported as an error so every case reads the same way. */
function scan(src, file = 'x.ts') {
  const keys = new Set();
  const errors = [];
  // The file name matters only for forwarder entries, which are listed per file.
  const used = new Map();
  try { scanSource(file, src, { keys, errors, used }); } catch (e) { errors.push(e.message); }
  return { keys: [...keys], errors };
}
/** The snippet must scan cleanly and yield exactly these keys. */
const reads = (what, src, keys) => { const r = scan(src); check(`${what}: ${JSON.stringify(r)}`, !r.errors.length && eq(r.keys, keys)); };
/** The snippet must be reported, with a message holding `part`. */
const rejects = (what, src, part) => { const r = scan(src); check(`${what}: ${JSON.stringify(r)}`, r.errors.some((e) => e.includes(part))); };

// 1. Forms that must be read.
reads('quotes and escapes', 'l10n.t(\'It\\\'s "a"\'); l10n.t("b\\n\\u2019\\u{1F600}\\x41");', ['It\'s "a"', 'b\n’\u{1F600}A']);
reads('line continuation', "l10n.t('a\\\r\nb');", ['ab']);
reads('plain template, CRLF', 'l10n.t(`a\r\nb`);', ['a\nb']);
reads('multi-line call with comments and trailing comma', "vscode.l10n\n  .t(\n    // note\n    /* more */ 'a {0}',\n    n,\n  );", ['a {0}']);
reads('comments hide calls', "// l10n.t('no')\n/* l10n.t('no') */\n/**\n * l10n.t('no')\n */\nl10n.t('yes'); // vscode.l10n.t('no')", ['yes']);
reads('strings hide comment openers', "const u = 'http://x'; const g = 'src/*'; l10n.t('a');", ['a']);
reads('calls inside nested templates', "const s = `x ${`y ${l10n.t('in')} ${{ a: 1 }.a}`} z ${l10n.t('two')}`;", ['in', 'two']);
reads('template text is not code', "const s = `l10n ' \" // /* ${1}`; l10n.t('a');", ['a']);
reads('regex with quotes and backticks', "s.replace(/[\"'`/]/g, ''); const r = /\\/\\*`/; l10n.t('a');", ['a']);
reads('regex after block, return and substitution', "function f() { if (x) { y(); }\n/`/.test(s); return /'/.test(s); }\nconst t = `${a}${/`/.source}`; l10n.t('a');", ['a']);
reads('division is not a regex', "const a = i++ / 2 + 1 / 3; const b = x! / 2 + 1 / 3; const c = o.in / 2 + 1 / 3; const d = (1) / 2 / 3; l10n.t('a');", ['a']);
reads('bundle and uri members', "if (vscode.l10n.bundle || vscode.l10n.uri) {} l10n.t('a');", ['a']);
reads('translator given a table entry', "tr(IDLE_STRINGS.opening, 'x'); tr(k === 'self' ? IDLE_STRINGS.a : IDLE_STRINGS['b']);", []);

// 2. Forms that must fail loudly instead of leaving a string out.
rejects('concatenation', "l10n.t('a' + 'b');", 'not a string literal');
rejects('template with a substitution', 'l10n.t(`a ${b}`);', 'not a string literal');
rejects('object form', "l10n.t({ message: 'a' });", 'not a string literal');
rejects('unlisted variable', 'l10n.t(msg);', 'not a string literal');
rejects('l10n.t as a value', 'const f = vscode.l10n.t;', 'without being called');
rejects('destructured t', "const { t } = vscode.l10n; t('a');", 'used other than');
rejects('aliased l10n', "const x = vscode.l10n; x.t('a');", 'used other than');
rejects('named import', "import { l10n } from 'vscode';", 'used other than');
rejects('literal to a translator', "tr('a');", 'string literal passed');
rejects('literal in a translator ternary', "d.tr(x ? 'a' : IDLE_STRINGS.b);", 'string literal passed');
rejects('unlisted table to a translator', 'tr(OTHER_STRINGS.a);', 'unlisted table');
// The guard does not depend on how a table, variable or helper is spelled.
rejects('differently named table to a translator', 'tr(LABELS.a);', 'unlisted table LABELS');
rejects('differently named table in a fallback', 'tr(IDLE_STRINGS.a ?? captions[k]);', 'unlisted table captions');
rejects('variable to a translator', 'tr(message);', 'other than an entry');
rejects('function result to a translator', 'tr(pick(IDLE_STRINGS.a));', 'other than an entry');
rejects('differently named translator parameter', "function f(say: DriftTr) {}", 'not a guarded name');
rejects('optional translator parameter under another name', 'function f(say?: DriftTr) {}', 'not a guarded name');
rejects('translator copied to another name', 'const say = tr;', 'copied to another name');
reads('translator default value', 'function f(tr: DriftTr = fillPlain) { tr(IDLE_STRINGS.a); }', []);
// A forwarder's pinned line ties its helper name and table.
const pinned = (n, from, to) => scan(FORWARDERS[n].code.replace(from, to), FORWARDERS[n].file).errors;
check('pinned forwarder lines scan cleanly', FORWARDERS.every((f, n) => !pinned(n, '', '').length));
check('renamed helper is reported', pinned(0, 'const tr', 'const say').some((e) => e.includes('forwarder line')));
check('swapped table is reported', pinned(2, 'entries(DIGEST_TEXT)', 'entries(OTHER)').some((e) => e.includes('forwarder line')));
rejects('new helper that is not listed', 'const say = (s: string) => vscode.l10n.t(s);', 'not a listed forwarder');
check('declared helper must match the bound name', forwarderProblems([{ ...FORWARDERS[0], helper: 'say' }]).length === 1 && !forwarderProblems(FORWARDERS).length);
rejects('unterminated string at end of file', "const a = 'x", 'unterminated string');
rejects('unterminated template', 'const a = `x', 'unterminated template');
rejects('unclosed brace', 'function f() {', 'unclosed');
rejects('stray brace', '}', 'unmatched');
// A "/" after the ")" of a statement head starts a regex; after any other ")" it divides.
reads('regex after a statement head', "if (x) /'/.test(s); while (f(y)) /`/.exec(s); for (const a of b) /\"/.test(a); l10n.t('a');", ['a']);
reads('regex after for await and else-if', "for await (const a of b) /'/.test(a); if (a) {} else if (b) /'/.test(s); l10n.t('a');", ['a']);
reads('division after a call and a member named like a keyword', "const a = f(1) / 2 / 3; const b = o.if(1) / 2 / 3; l10n.t('a');", ['a']);
// "{} / n" is still read as a regex (see the tokenizer); a call it swallows must be reported, also when a comment
// marker inside a string precedes it on the line.
rejects('call swallowed by a misread division', "a = {} / 2; l10n.t('a') / 3;", 'did not see the call');
rejects('comment marker in a string does not hide a swallowed call', "const u = 'a // b /* c'; a = {} / 2; l10n.t('a') / 3;", 'did not see the call');
reads('call after a comment marker inside a string', "const u = 'a // l10n'; l10n.t('a');", ['a']);
reads('call named in a trailing comment without a space', "f();// l10n.t('no')\nl10n.t('a');", ['a']);
check('line numbers survive a line continuation', tokenize("a('x\\\ny');\nb", 'n').pop().line === 3);

// 3. With no translation loaded VS Code returns the English argument with its placeholders filled. The stand-in follows
// vscode.l10n.t as implemented in the VS Code 1.148.0 extension host: the arguments are the rest list, or the object
// given as the second argument; with no arguments the text is returned untouched; "{name}" takes args[name] and stays
// when that is null or undefined. The { message, args } call form is left out: the extractor rejects it.
const fill = (message, ...rest) => {
  const args = !rest.length || typeof rest[0] !== 'object' ? rest : rest[0] || {};
  return Object.keys(args).length === 0 ? message : message.replace(/{([^}]+)}/g, (all, k) => args[k] ?? all);
};
check('stand-in: positional arguments', fill('{1} {0} {2}', 'a', 0) === '0 a {2}');
check('stand-in: named arguments', fill('{who} {n} {x y}', { who: 'w', n: null, 'x y': false }) === 'w {n} false');
check('stand-in: no arguments leaves the text', fill('{0} {a}') === '{0} {a}');
// Everything else the loaded modules touch at import time (decoration types, theme colors) is an inert stand-in.
const inert = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : inert), apply: () => inert, construct: () => inert });
const vscode = new Proxy({ l10n: { t: fill } }, { get: (t, k) => (k in t ? t[k] : inert) });
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
const { digestTextL10n } = require(path.join(OUT, 'digestRun.js'));
const { DIGEST_TEXT } = require(path.join(OUT, 'webviewDigest.js'));
const { driftTextWith, fillPlain } = require(path.join(OUT, 'digestMd.js'));
const { idleMsg } = require(path.join(OUT, 'activityIdle.js'));
Module._load = load;

// {0} stays in the text when no argument is given: the page fills it later.
check('digest page strings read as English', eq(digestTextL10n(), DIGEST_TEXT));
const lineOf = (d) => [d.line('p'), d.dialog(1), d.dialog(2), d.stop(1), d.stop(2), d.join];
check('drift line reads the same through the host translator', eq(lineOf(driftTextWith(fill)), lineOf(driftTextWith(fillPlain))));
check('drift placeholders are filled', lineOf(driftTextWith(fill)).every((s) => typeof s === 'string' && !/\{\d\}/.test(s)));
const info = { title: 'T', dot: 'waiting', others: 2, followed: true };
const idle = idleMsg(info, fill);
check('idle caption reads the same through the host translator', eq(idle, idleMsg(info)) && !/\{\d\}/.test(JSON.stringify(idle)));

// 4. The Options screen resolves a %key% that reaches it unresolved, and reads no file otherwise.
const { resolveLeftoverNls, parseSchema } = require(path.join(OUT, 'optionsForm.js'));
const nlsFiles = { 'package.nls.json': { t: 'Title', d: { message: 'Help' }, e: 'Choice' }, 'package.nls.xx.json': { t: 'Locale title' } };
const raw = { 'saropaChats.a': { type: 'string', title: '%t%', description: '%d%', enum: ['v'], enumDescriptions: ['%e%'], default: '%USERPROFILE%' } };
const shown = (lang, read = (f) => nlsFiles[f]) => parseSchema(resolveLeftoverNls(raw, read, lang))[0];
check('leftover keys resolve from English', shown('en').label === 'Title' && shown('en').help === 'Help' && shown('en').choices[0].label === 'v: Choice');
check('locale entries win, English fills the rest', shown('XX').label === 'Locale title' && shown('xx').help === 'Help');
check('a value that is no key stays', shown('en').def === '%USERPROFILE%');
check('unreadable NLS files do not throw', shown('en', () => { throw new Error('no file'); }).label === '%t%');
const done = { 'saropaChats.a': { title: 'Done' } };
check('translated manifest is passed through unread', resolveLeftoverNls(done, () => { throw new Error('read'); }, 'en') === done);

// 5. Translation temp files stay out of git and the package. The translation hub (rule packaging.l10n_tmp_not_ignored)
// probes l10n/bundle.l10n.de.tmp against both files; its own writer uses the .saropa-translate-tmp- prefix.
for (const file of ['.gitignore', '.vscodeignore']) {
  const patterns = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/).map((x) => x.trim());
  check(`${file} ignores l10n/*.tmp`, patterns.includes('l10n/*.tmp'));
  check(`${file} ignores the hub temp files`, patterns.includes('**/.saropa-translate-tmp-*'));
  // A later "!" line would take a temp file back in.
  check(`${file} re-includes no temp file`, !patterns.some((x) => x.startsWith('!') && /tmp|l10n/.test(x)));
}

// 6. check_l10n.js against a copy of the wiring in a temporary folder. The locale files there reuse the English text,
// so no translation is involved. Timestamps are kept, so the copied build output stays as fresh as the original.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-l10n-'));
try {
  for (const name of ['package.json', 'package.nls.json', 'l10n', 'src', 'scripts']) {
    fs.cpSync(path.join(ROOT, name), path.join(tmp, name), { recursive: true, preserveTimestamps: true });
  }
  fs.cpSync(OUT, path.join(tmp, 'out'), { recursive: true, preserveTimestamps: true });
  const run = () => spawnSync(process.execPath, [path.join(tmp, 'scripts', 'checks', 'check_l10n.js')], { encoding: 'utf8', env: { ...process.env, CCS_OUT: path.join(tmp, 'out') } });
  /** The check must exit with `status` and say `part`. */
  const expect = (what, status, part) => {
    const r = run();
    check(`${what}: exit ${r.status} ${r.stderr}${r.stdout}`.slice(0, 600), r.status === status && (r.stdout + r.stderr).includes(part));
    return r;
  };
  const english = JSON.parse(fs.readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.json'), 'utf8'));
  const locale = path.join(tmp, 'l10n', 'bundle.l10n.xx.json');
  const holed = Object.keys(english).find((k) => k.includes('{0}'));
  const { [holed]: dropped, ...partial } = english;
  const parity = (what, text, status, part) => { fs.writeFileSync(locale, text); expect(what, status, part); };
  parity('complete locale passes', JSON.stringify(english), 0, 'check passed');
  parity('missing key warns', JSON.stringify(partial), 0, 'is missing the key');
  parity('extra key warns', JSON.stringify({ ...english, 'Old wording {0}': 'Old wording' }), 0, 'does not have');
  parity('broken placeholder fails', JSON.stringify({ ...english, [holed]: dropped.replace('{0}', '{9}') }), 1, 'placeholders differ');
  parity('empty text fails', JSON.stringify({ ...english, [holed]: ' ' }), 1, 'empty text');
  parity('invalid JSON fails', '{', 1, 'cannot be read');
  fs.rmSync(locale);

  // A source newer than its build output, then no build output at all.
  const later = new Date(fs.statSync(path.join(tmp, 'out', 'activityIdle.js')).mtimeMs + 60000);
  fs.utimesSync(path.join(tmp, 'src', 'activityIdle.ts'), later, later);
  check('stale build output is named', buildProblems(path.join(tmp, 'src'), path.join(tmp, 'out')).some((e) => e.includes('stale')));
  const r = expect('stale build output fails the check', 1, 'build output stale');
  check('stale build output is the only report', !r.stderr.includes('which no source uses'));
  fs.rmSync(path.join(tmp, 'out'), { recursive: true });
  expect('missing build output fails the check', 1, 'build output missing');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures.length) { console.error('check_l10n_extract FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('check_l10n_extract OK: tokenizer cases, rejected forms, English fallback, manifest key guard, ignore patterns, locale parity, build freshness');
