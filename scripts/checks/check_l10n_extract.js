// Fails when the bundle extractor misreads TypeScript, stops rejecting a form that hides strings, or when the
// host's translated tables stop reading as the English source with no translation loaded.
const path = require('path');
const Module = require('module');
const { scanSource, tokenize } = require('../l10n_extract');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Scans a source snippet; a tokenizer throw is reported as an error so every case reads the same way. */
function scan(src) {
  const keys = new Set();
  const errors = [];
  try { scanSource('x.ts', src, { keys, errors, used: new Map() }); } catch (e) { errors.push(e.message); }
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
rejects('unterminated string at end of file', "const a = 'x", 'unterminated string');
rejects('unterminated template', 'const a = `x', 'unterminated template');
rejects('unclosed brace', 'function f() {', 'unclosed');
rejects('stray brace', '}', 'unmatched');
// A regex right after ")" is the one form read as division; what it holds must not pass silently.
rejects('regex with a quote after a parenthesis', "if (x) /'/.test(s);\nl10n.t('a');", 'unterminated string');
rejects('call swallowed by misread backticks', "if (x) /`/.test(s);\nl10n.t('a');\nif (x) /`/.test(s);", 'did not see the call');
check('line numbers survive a line continuation', tokenize("a('x\\\ny');\nb", 'n').pop().line === 3);

// 3. With no translation loaded VS Code returns the English argument with its placeholders filled. A stand-in does the
// same, and every host table passed through it must read as its English source.
const fill = (m, ...a) => {
  const args = a.length === 1 && a[0] && typeof a[0] === 'object' ? a[0] : a;
  return m.replace(/\{(\w+)\}/g, (all, k) => (args[k] === undefined ? all : String(args[k])));
};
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

if (failures.length) { console.error('check_l10n_extract FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('check_l10n_extract OK: tokenizer cases, rejected forms, English fallback of host tables');
