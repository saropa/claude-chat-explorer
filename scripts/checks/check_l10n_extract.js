// Fails when the bundle extractor misreads TypeScript, stops rejecting a form that hides strings, when the host's
// translated tables stop reading as the English source with no translation loaded, or when a guard around the wiring
// (manifest keys, ignore patterns, locale parity, build freshness) stops working.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { FORWARDERS, scanSource, tokenize, declaredTables, readTables, extract, forwarderProblems, buildProblems } = require('../l10n_extract');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const failures = [];
// Checks that need a promise; the report at the end waits for all of them.
const asyncChecks = [];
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

// 7. Strings modules are discovered, so these rules replace a registry entry.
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

// 8. The shared helpers.
const { msgFill, msgPlural, msgMatch, localize, localizeHtml } = require(path.join(OUT, 'l10nTable.js'));
check('fill keeps an unfilled placeholder and a "$&" argument', msgFill('{0} {1}', '$&') === '$& {1}');
check('plural picks the whole string', msgPlural(1, '{0} file', '{0} files') === '1 file' && msgPlural(2, '{0} file', '{0} files') === '2 files' && msgPlural(0, 'one {1}', 'none {1}', 'x') === 'none x');
const pairs = [['Failed', 'F!'], ['Failed: {0}', 'F: {0}'], ['{0} of {1} (git)', '{1} / {0} (git)'], ['{0}', 'never'], ['a.b {0}', 'AB {0}']];
check('exact message', msgMatch('Failed', pairs) === 'F!');
check('pattern message keeps its value', msgMatch('Failed: a $1\nb', pairs) === 'F: a $1\nb');
check('captures can be reordered', msgMatch('2 of 9 (git)', pairs) === '9 / 2 (git)');
// A subagent description holding the words of a longer pattern must not pick that pattern (the real REASON entries).
const notes = [['subagent {0} ran in {1}', 'R {0} | {1}'], ['subagent {0} created {1}', 'C {0} | {1}'], ['timed out', 'T!'], ['error', 'E!'], ['Could not read git state: {0}', 'G: {0}']];
check('a description with another pattern\'s words keeps its own sentence', msgMatch('subagent ab12 (check what hooks created) ran in wt-x', notes) === 'R ab12 (check what hooks created) | wt-x');
check('a note without a description still matches the longer pattern', msgMatch('subagent ab12 created wt-x', notes) === 'C ab12 | wt-x');
check('with no balanced parse the first parse is kept', msgMatch('subagent ab12 (a created b ran in c', notes) === 'C ab12 (a | b ran in c');
// A known reason inside a known message is translated as well; a one-word value that could be a name is not.
check('a known multi-word reason inside a message is translated', msgMatch('Could not read git state: timed out', notes) === 'G: T!');
check('a one-word value inside a message stays as it is', msgMatch('Could not read git state: error', notes) === 'G: error');
check('unknown text, regex characters and a bare placeholder never match', msgMatch('aXb c', pairs) === 'aXb c' && msgMatch('other', pairs) === 'other' && msgMatch('', pairs) === '' && msgMatch(undefined, pairs) === undefined);
const pseudo = (s) => `~${s}~`;
check('localize translates values only', eq(localize({ a: 'x {0}' }, pseudo), { a: '~x {0}~' }) && eq(localize({ a: 'x' }), { a: 'x' }));
check('localizeHtml escapes markup and leaves the apostrophe', localizeHtml({ a: '<"it\'s"> & more' }).a === '&lt;&quot;it\'s&quot;&gt; &amp; more');

// 9. Every page builder hands its translator to the page, and every page script is valid, self-contained JavaScript.
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
const { hostTr } = require(path.join(OUT, 'l10nHost.js'));
const { pageStrings, knownMessage, PAGE_TABLES } = require(path.join(OUT, 'pageStrings.js'));
Module._load = load;
check('hostTr fills through vscode.l10n', hostTr('a {0}', 1) === 'a 1');
// The editor tab of an untitled web session is translated; a real title is passed through, even one that is a message.
const { webTabTitle } = require(path.join(OUT, 'webApi.js'));
const mark = (s) => `~${s}~`;
check('untitled web tab name is translated', webTabTitle('Untitled web session', mark) === '~Untitled web session~' && webTabTitle('Untitled web session') === 'Untitled web session');
check('a real web title is not translated', webTabTitle('Could not load details', mark) === 'Could not load details');
// The internal faults of the worker and the digest store are known messages, so their display sites translate them.
const { ERROR_STRINGS } = require(path.join(OUT, 'stringsErrors.js'));
check('internal fault messages translate at display', ['indexNotReady', 'badDigestState', 'badSessionId'].every((k) => ERROR_STRINGS[k] && knownMessage(ERROR_STRINGS[k], mark) === `~${ERROR_STRINGS[k]}~`));
// The thrower must use the table text, or knownMessage has nothing to match: a bad id is refused with exactly that text.
const { writeDigest } = require(path.join(OUT, 'digestStore.js'));
asyncChecks.push(writeDigest(os.tmpdir(), { id: '../not-a-session' }).then(() => failures.push('writeDigest accepted a bad session id'), (e) => check(`writeDigest refuses a bad id with the table text (${e.message})`, e.message === ERROR_STRINGS.badSessionId)));
// Every part name the size cap stores has a display entry; a new part without one would show its stored English name.
const { CAP_PART } = require(path.join(OUT, 'digest.js'));
const capKeys = JSON.parse((/const DG_CAP=(\{[^\n]*\});/.exec(require(path.join(OUT, 'webviewDigest.js')).DIGEST_JS) || [])[1] || '{}');
check('every stored size-cap part name has a translated display name', Object.values(CAP_PART).every((p) => typeof DIGEST_TEXT[capKeys[p]] === 'string'));
// A card-work object built without a translator shows English badges and tooltips without any error, so the wiring is pinned.
// That the given translator is used is checked in check_scan.js; this pins that extension.ts gives it one.
const chatWorkPin = /new ChatWork\(\{[^;]*?\btr: hostTr\b[^;]*?\}\);/;
const extensionSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
check('the sidebar hands ChatWork the host translator', chatWorkPin.test(extensionSrc));
// The pin must also fail when the line is gone, or it proves nothing: the same source without "tr: hostTr" is rejected.
check('the ChatWork pin rejects a construction without the translator', !chatWorkPin.test(extensionSrc.replace(/\btr: hostTr,?/, '')) && extensionSrc.replace(/\btr: hostTr,?/, '') !== extensionSrc);
const tables = {
  ...require(path.join(OUT, 'stringsSidebar.js')), ...require(path.join(OUT, 'stringsStatus.js')),
  ...require(path.join(OUT, 'stringsPanels.js')), ...require(path.join(OUT, 'stringsErrors.js')),
  ...require(path.join(OUT, 'stringsBgTasks.js')),
};
// A probe entry in each table: compiled tables are plain objects, so the check can add one and remove it again.
const PROBE = 'Probe </script> "{0}"';
const probed = ['SIDEBAR_STRINGS', 'STATUS_STRINGS', 'ACTIVITY_STRINGS', 'OPTIONS_STRINGS', 'CONFIG_STRINGS', 'ERROR_STRINGS', 'BG_TASK_STRINGS'];
for (const n of probed) { tables[n].zzProbe = `${n} ${PROBE}`; }
const { html } = require(path.join(OUT, 'webview.js'));
const { openWorkHtml } = require(path.join(OUT, 'openWorkHtml.js'));
const { activityHtml, browserPage } = require(path.join(OUT, 'activityHtml.js'));
const { optionsHtml } = require(path.join(OUT, 'optionsHtml.js'));
const { configHtml } = require(path.join(OUT, 'claudeConfigHtml.js'));
const { bgTasksHtml } = require(path.join(OUT, 'bgTaskHtml.js'));
const browserArgs = { title: 't', fadeMs: 1000, subtitle: 's', lost: 'l', focus: { sent: 'a', done: 'b', failed: 'c' } };
const pages = [
  ['sidebar', (tr) => html(4000, tr), 'SIDEBAR_STRINGS'],
  ['status', (tr) => openWorkHtml('1.0.0', tr), 'STATUS_STRINGS'],
  ['activity', (tr) => activityHtml(4000, tr), 'ACTIVITY_STRINGS'],
  ['browser', (tr) => browserPage(browserArgs, tr), 'ACTIVITY_STRINGS'],
  ['options', (tr) => optionsHtml([], {}, tr), 'OPTIONS_STRINGS'],
  ['config', (tr) => configHtml({ global: { facts: [], findings: [] } }, tr), 'CONFIG_STRINGS'],
  ['bgTasks', (tr) => bgTasksHtml(tr), 'BG_TASK_STRINGS'],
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

// 10. Placeholder parity between the tables and their use sites. A call that fills an entry with fewer arguments than it
// has placeholders shows a literal "{1}" in every language; English review misses it when the short branch is rare. A call
// with no arguments is a deferred fill (translated now, filled later by msgFill) and is skipped.
const SRC = path.join(ROOT, 'src');
const parityTables = { ...tables, IDLE_STRINGS: require(path.join(OUT, 'activityIdle.js')).IDLE_STRINGS, DRIFT_STRINGS: require(path.join(OUT, 'digestMd.js')).DRIFT_STRINGS, DIGEST_TEXT };
// L_<name> and EN_<name> in page scripts: matched to their table by content, so a new page table needs no entry here.
const pageWorld = vm.createContext({});
vm.runInContext(Object.keys(PAGE_TABLES).map((p) => pageStrings(p).replace(/\bconst /g, 'var ')).join('\n'), pageWorld);
for (const k of Object.keys(pageWorld).filter((x) => /^EN_/.test(x))) {
  const hit = Object.entries(parityTables).find(([, t]) => eq(t, pageWorld[k]));
  check(`page table ${k} matches a strings table`, !!hit);
  if (hit) { parityTables['L_' + k.slice(3)] = hit[1]; parityTables[k] = hit[1]; }
}
/** Highest placeholder number + 1: the arguments a fill needs so that no "{n}" is left in the text. */
const needs = (s) => Math.max(0, ...[...s.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]) + 1));
/** The top-level arguments of a call whose "(" ends just before `i`; quotes and brackets nest, as in the page scripts. */
function callArgs(src, i) {
  const out = []; let depth = 0, cur = '', q = '';
  for (; i < src.length; i++) {
    const c = src[i];
    if (q) { cur += c; if (c === '\\') { cur += src[++i]; } else if (c === q) { q = ''; } continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
    if ('([{'.includes(c)) { depth++; }
    if (')]}'.includes(c)) { if (!depth) { if (cur.trim()) { out.push(cur.trim()); } return out; } depth--; }
    if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  return out;
}
/** Every resolved fill in one source file and the ones short of arguments, as "file:line ..." texts. */
function parityOf(file, src) {
  const found = { calls: 0, short: [] };
  // Short local names for a table (t = localizeHtml(SIDEBAR_STRINGS, tr), s=L_SIDEBAR); the nearest one before a call wins.
  const aliases = [...src.matchAll(/\b([A-Za-z]{1,3})\s*=\s*(?:localize(?:Html)?\()?([A-Z][A-Z_]*)\b/g)].filter((m) => parityTables[m[2]]).map((m) => ({ at: m.index, name: m[1], table: m[2] }));
  /** The table entries an argument expression names: T.key, alias.key, or either side of a ternary. */
  const entries = (expr, at) => [...expr.matchAll(/\b([A-Za-z_][A-Za-z_]*)\.(\w+)\b/g)].flatMap((m) => {
    const al = aliases.filter((a) => a.at < at && a.name === m[1]).pop();
    const t = parityTables[m[1]] || (al && parityTables[al.table]);
    return t && typeof t[m[2]] === 'string' ? [[m[0], t[m[2]]]] : [];
  });
  for (const m of src.matchAll(/\b(msgFill|msgPlural|hostTr|tr)\(/g)) {
    const args = callArgs(src, m.index + m[0].length);
    // msgPlural(n, one, many, ...rest) fills {0} with n and the rest after it; the others fill from their second argument.
    const [texts, given] = m[1] === 'msgPlural' ? [args.slice(1, 3), args.length - 2] : [args.slice(0, 1), args.length - 1];
    if (given <= 0) { continue; }
    const line = src.slice(0, m.index).split('\n').length;
    for (const [name, text] of texts.flatMap((e) => entries(e, m.index))) {
      found.calls++;
      if (given < needs(text)) { found.short.push(`${file}:${line} ${m[1]}(${name}) gives ${given} argument(s) for "${text}"`); }
    }
  }
  return found;
}
let parityCalls = 0;
for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.ts'))) {
  const r = parityOf(file, fs.readFileSync(path.join(SRC, file), 'utf8'));
  parityCalls += r.calls;
  r.short.forEach((x) => failures.push(`placeholder parity: ${x}`));
}
// Seen failing: an entry with two placeholders filled with one argument, directly, through an alias and in a page ternary.
const two = Object.entries(parityTables.SIDEBAR_STRINGS).find(([, v]) => needs(v) === 2)[0];
const shortSrc = `msgFill(SIDEBAR_STRINGS.${two}, a); const s=L_SIDEBAR; tr(x ? s.${two} : s.${two}, a); msgFill(SIDEBAR_STRINGS.${two}, a, b);`;
check('placeholder parity reports a short fill (direct, alias, ternary) and passes a full one', parityOf('x.ts', shortSrc).short.length === 3 && parityOf('x.ts', shortSrc).calls === 4);
// A floor, so a change that stops the scan from resolving calls (a renamed helper or table) cannot pass by finding none.
check(`placeholder parity resolved ${parityCalls} calls (expected at least 400)`, parityCalls >= 400);

// The report waits for the checks that need a promise (the refused digest write).
Promise.all(asyncChecks).then(() => {
  if (failures.length) { console.error('check_l10n_extract FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
  console.log(`check_l10n_extract OK: tokenizer cases, rejected forms, strings modules, translation helpers, page builders, English fallback, manifest key guard, ignore patterns, locale parity, build freshness, placeholder parity (${parityCalls} calls)`);
});
