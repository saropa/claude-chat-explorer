// Fails when the bundle extractor misreads TypeScript, stops rejecting a form that hides strings, or when the
// host's translated tables stop reading as the English source with no translation loaded.
const path = require('path');
const Module = require('module');
const vm = require('vm');
const { scanSource, tokenize, declaredTables, readTables, extract } = require('../l10n_extract');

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

// 4. Strings modules are discovered, so these rules replace a registry entry.
const moduleScan = (src) => { const errors = []; return { names: declaredTables('stringsX.ts', src, errors), errors }; };
check('declared tables are found, comments ignored', eq(moduleScan("// export const NO_STRINGS\nexport const A_STRINGS = { a: 'x' } as const;\nexport const B_STRINGS = {} as const;"), { names: ['A_STRINGS', 'B_STRINGS'], errors: [] }));
for (const src of ['export function f() {}', 'export const OTHER = 1;', 'export { a };', 'export type T = string;']) {
  check(`strings module rejects ${src}`, moduleScan(src).errors.length === 1);
}
const readModule = (mod, declared) => { const keys = new Set(), errors = []; readTables('stringsX.ts', mod, declared, keys, errors); return { keys: [...keys], errors }; };
check('table values become keys', eq(readModule({ A_STRINGS: { a: 'x', b: 'y' } }, ['A_STRINGS']), { keys: ['x', 'y'], errors: [] }));
check('a nested table value is an error', readModule({ A_STRINGS: { a: {} } }, ['A_STRINGS']).errors.length === 1);
check('a stale build is an error', readModule({}, ['A_STRINGS']).errors.length === 1);
rejects('literal to hostTr', "hostTr('a');", 'string literal passed');
rejects('inline object to localize', "localize({ a: 'x' }, tr);", 'needs a table');
rejects('unknown table to localizeHtml', 'localizeHtml(NOPE, tr);', 'needs a table');
reads('listed table to localize', 'localize(IDLE_STRINGS, tr); localizeHtml(DIGEST_TEXT);', []);
check('the real sources extract cleanly', eq(extract().errors, []));

// 5. The shared helpers.
const { msgFill, msgPlural, msgMatch, localize, localizeHtml } = require(path.join(OUT, 'l10nTable.js'));
check('fill keeps an unfilled placeholder and a "$&" argument', msgFill('{0} {1}', '$&') === '$& {1}');
check('plural picks the whole string', msgPlural(1, '{0} file', '{0} files') === '1 file' && msgPlural(2, '{0} file', '{0} files') === '2 files' && msgPlural(0, 'one {1}', 'none {1}', 'x') === 'none x');
const pairs = [['Failed', 'F!'], ['Failed: {0}', 'F: {0}'], ['{0} of {1} (git)', '{1} / {0} (git)'], ['{0}', 'never'], ['a.b {0}', 'AB {0}']];
check('exact message', msgMatch('Failed', pairs) === 'F!');
check('pattern message keeps its value', msgMatch('Failed: a $1\nb', pairs) === 'F: a $1\nb');
check('captures can be reordered', msgMatch('2 of 9 (git)', pairs) === '9 / 2 (git)');
check('unknown text, regex characters and a bare placeholder never match', msgMatch('aXb c', pairs) === 'aXb c' && msgMatch('other', pairs) === 'other' && msgMatch('', pairs) === '' && msgMatch(undefined, pairs) === undefined);
const pseudo = (s) => `~${s}~`;
check('localize translates values only', eq(localize({ a: 'x {0}' }, pseudo), { a: '~x {0}~' }) && eq(localize({ a: 'x' }), { a: 'x' }));
check('localizeHtml escapes markup and leaves the apostrophe', localizeHtml({ a: '<"it\'s"> & more' }).a === '&lt;&quot;it\'s&quot;&gt; &amp; more');

// 6. Every page builder hands its translator to the page, and every page script is valid, self-contained JavaScript.
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
const { hostTr } = require(path.join(OUT, 'l10nHost.js'));
const { pageStrings, knownMessage, PAGE_TABLES } = require(path.join(OUT, 'pageStrings.js'));
Module._load = load;
check('hostTr fills through vscode.l10n', hostTr('a {0}', 1) === 'a 1');
const tables = {
  ...require(path.join(OUT, 'stringsSidebar.js')), ...require(path.join(OUT, 'stringsStatus.js')),
  ...require(path.join(OUT, 'stringsPanels.js')), ...require(path.join(OUT, 'stringsErrors.js')),
};
// A probe entry in each table: compiled tables are plain objects, so the check can add one and remove it again.
const PROBE = 'Probe </script> "{0}"';
const probed = ['SIDEBAR_STRINGS', 'STATUS_STRINGS', 'ACTIVITY_STRINGS', 'OPTIONS_STRINGS', 'CONFIG_STRINGS', 'ERROR_STRINGS'];
for (const n of probed) { tables[n].zzProbe = `${n} ${PROBE}`; }
const { html } = require(path.join(OUT, 'webview.js'));
const { openWorkHtml } = require(path.join(OUT, 'openWorkHtml.js'));
const { activityHtml, browserPage } = require(path.join(OUT, 'activityHtml.js'));
const { optionsHtml } = require(path.join(OUT, 'optionsHtml.js'));
const { configHtml } = require(path.join(OUT, 'claudeConfigHtml.js'));
const browserArgs = { title: 't', fadeMs: 1000, subtitle: 's', lost: 'l', focus: { sent: 'a', done: 'b', failed: 'c' } };
const pages = [
  ['sidebar', (tr) => html(4000, tr), 'SIDEBAR_STRINGS'],
  ['status', (tr) => openWorkHtml('1.0.0', tr), 'STATUS_STRINGS'],
  ['activity', (tr) => activityHtml(4000, tr), 'ACTIVITY_STRINGS'],
  ['browser', (tr) => browserPage(browserArgs, tr), 'ACTIVITY_STRINGS'],
  ['options', (tr) => optionsHtml([], {}, tr), 'OPTIONS_STRINGS'],
  ['config', (tr) => configHtml({ global: { facts: [], findings: [] } }, tr), 'CONFIG_STRINGS'],
];
for (const [name, build, table] of pages) {
  const page = build(pseudo);
  const scripts = [...page.matchAll(/<script nonce="[^"]*">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  check(`${name}: the translated table reaches the script, with "<" escaped`, scripts.join('\n').includes(`~${table} Probe \\u003c/script> \\"{0}\\"~`));
  // A compiled import reference (x_1.y or exports.y) inside page script means a copied function closed over a host import.
  check(`${name}: no host module reference in the page script`, !scripts.some((s) => /\b[A-Za-z]\w*_1\.\w|\bexports\./.test(s)));
  scripts.forEach((s, i) => { try { new vm.Script(s); } catch (e) { failures.push(`${name}: script ${i} does not parse: ${e.message}`); } });
}
// The page's own copy of the helpers works without anything from the host.
const world = vm.createContext({});
vm.runInContext(pageStrings('sidebar', pseudo) + '\nthis.r=[msgFill("{0}!",1),msgPlural(2,"{0} a","{0} b"),msgKnown("ERROR_STRINGS Probe </script> \\"z\\""),msgKnown("zz"),L_ERR.zzProbe,EN_ERR.zzProbe];', world);
check('page helpers run: ' + JSON.stringify(world.r), eq(world.r, ['1!', '2 b', '~ERROR_STRINGS Probe </script> "z"~', 'zz', `~ERROR_STRINGS ${PROBE}~`, `ERROR_STRINGS ${PROBE}`]));
check('host knownMessage translates a known pattern', knownMessage('ERROR_STRINGS Probe </script> "q"', pseudo) === '~ERROR_STRINGS Probe </script> "q"~');
check('every page builds its table source', Object.keys(PAGE_TABLES).every((p) => pageStrings(p).includes('function msgKnown')));
for (const n of probed) { delete tables[n].zzProbe; }

if (failures.length) { console.error('check_l10n_extract FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('check_l10n_extract OK: tokenizer cases, rejected forms, strings modules, translation helpers, page builders, English fallback of host tables');
