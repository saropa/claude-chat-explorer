// Fails when a translation could break a page. No locale file ships, so every translated path otherwise runs only with
// English, which has no quotes, backslashes or markup and never moves a placeholder. Here every page is built with a
// hostile pseudo-translation (l10n_hostile.js) and must still parse, run and escape it:
//   1. the watch itself is seen failing on pages that are wrong on purpose (so a silent watch cannot pass);
//   2. each page builder's output: no raw translated markup, balanced script blocks, every script parses, start-up runs;
//   3. the page checks (sidebar, status, Activity, digest card, pull request rows) run their whole scenarios translated:
//      only exceptions, console.error, unescaped or twice-escaped markup and translated text posted to the host count,
//      because their own assertions expect English.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { MARK, hostileTr, markupProblems, installTranslator } = require('./l10n_hostile');
const { createHarness } = require('./webview_harness');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const HOSTILE = path.join(__dirname, 'l10n_hostile.js');
const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-l10n-hostile-'));

/**
 * Runs node with the hostile preload and returns what the watch recorded. `args` is a script path or ['-e', code].
 * The page checks' own exit code is ignored: their English assertions fail by design under a translation.
 */
function watched(name, args) {
  const out = path.join(tmp, name + '.json');
  const r = spawnSync(process.execPath, ['-r', HOSTILE, ...args], { encoding: 'utf8', timeout: 300000, env: { ...process.env, CCS_L10N_HOSTILE_OUT: out } });
  // No record means the process died before its exit handler (a throw in the check itself, or the time limit).
  if (!fs.existsSync(out)) { failures.push(`${name}: no record (exit ${r.status}, signal ${r.signal}): ${String(r.stderr).slice(0, 400)}`); return undefined; }
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

try {
  // 1. Controls. Each page below is wrong in one way the watch must catch; a watch that reports nothing here is broken.
  const harness = JSON.stringify(path.join(__dirname, 'webview_harness.js'));
  const table = JSON.stringify(path.join(OUT, 'l10nTable.js'));
  // The page gets one translated string as JSON (the right way); what its script then does with it is the fault.
  const control = (body) => `const { createHarness } = require(${harness}); const { fillPlain } = require(${table});
    const T = JSON.stringify(fillPlain('Probe {0}', 'x')).replace(/</g, '\\\\u003c');
    const h = createHarness({ page: '<div id="a"></div><script nonce="n">const T=' + T + ';' + ${JSON.stringify(body)} + '</script>', name: 'control' });
    h.start(); h.fire('a', 'click');`;
  const raw = watched('control-raw', ['-e', control("document.getElementById('a').innerHTML='<b>'+T+'</b>';")]);
  check('control: translated text written raw to innerHTML is caught', raw && raw.markup.some((m) => m.startsWith('unescaped translation')));
  const twice = watched('control-twice', ['-e', control("const e=(s)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');document.getElementById('a').innerHTML=e(e(T));")]);
  check('control: translated text escaped twice is caught', twice && twice.markup.some((m) => m.startsWith('translation escaped twice')));
  const thrown = watched('control-throw', ['-e', control("document.getElementById('a').addEventListener('click',()=>{new Function(\"return '\"+T+\"'\")();});")]);
  check('control: a script that breaks on a quote in the translation is caught', thrown && thrown.crashes.length === 1);
  const posted = watched('control-post', ['-e', control("acquireVsCodeApi().postMessage({type:'pick',label:T});")]);
  check('control: translated text posted to the host is caught', posted && posted.posts.length === 1);
  const clean = watched('control-clean', ['-e', control("const e=(s)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');document.getElementById('a').innerHTML=e(T);acquireVsCodeApi().postMessage({type:'pick',id:1});")]);
  check('control: a correct page is clean and its escaped text is counted', clean && !clean.crashes.length && !clean.markup.length && !clean.posts.length && clean.escaped === 1);
  check('control: markupProblems flags raw markup only', markupProblems(`a ${MARK}`).length === 1 && !markupProblems('a &lt;x-l10n&gt;').length);

  // 2. Every page builder, translated through its default translator and through the one it is handed.
  installTranslator();
  const { html } = require(path.join(OUT, 'webview.js'));
  const { openWorkHtml } = require(path.join(OUT, 'openWorkHtml.js'));
  const { activityHtml, browserPage } = require(path.join(OUT, 'activityHtml.js'));
  const { optionsHtml } = require(path.join(OUT, 'optionsHtml.js'));
  const { parseSchema } = require(path.join(OUT, 'optionsForm.js'));
  const { configHtml } = require(path.join(OUT, 'claudeConfigHtml.js'));
  const { bgTasksHtml } = require(path.join(OUT, 'bgTaskHtml.js'));
  const { analyse } = require(path.join(OUT, 'claudeConfig.js'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const entries = parseSchema(pkg.contributes.configuration.properties);
  const values = Object.fromEntries(entries.map((e) => [e.key, e.def]));
  // A configuration with findings in every severity, so the translated finding and fact texts are on the page.
  const G = '/h/.claude';
  const files = { [G + '/settings.json']: JSON.stringify({ cleanupPeriodDays: 'x', permissions: { allow: ['Bash(*)', 'Read', 'Read', 'Edit(x)'], deny: ['Edit(x)'] } }) };
  const report = analyse({ read: (p) => files[p], list: () => undefined }, G, '/w');
  // The browser page's texts come translated from the host (activityServer.ts), so they are hostile here as well.
  const browserArgs = { title: hostileTr('Probe title'), fadeMs: 1000, subtitle: hostileTr('Probe subtitle'), lost: hostileTr('Probe lost'), focus: { sent: hostileTr('a'), done: hostileTr('b'), failed: hostileTr('c') }, lang: 'de' };
  const pages = [
    ['sidebar', () => html(4000, hostileTr)],
    ['status', () => openWorkHtml('1.0.0', hostileTr)],
    ['activity', () => activityHtml(4000, hostileTr)],
    ['browser', () => browserPage(browserArgs, hostileTr)],
    ['options', () => optionsHtml(entries, values, hostileTr)],
    ['config', () => configHtml(report, hostileTr)],
    ['bgTasks', () => bgTasksHtml(hostileTr)],
  ];
  for (const [name, build] of pages) {
    let page = '';
    try { page = build(); } catch (e) { failures.push(`${name}: the builder threw: ${e.message}`); continue; }
    check(`${name}: the translation reaches the page`, page.includes('«'));
    markupProblems(page).forEach((p) => failures.push(`${name}: ${p}`));
    // A translated "</script>" that escaped JSON escaping would end a block early and leave a stray closing tag.
    check(`${name}: script tags are balanced`, (page.match(/<script\b/g) || []).length === (page.match(/<\/script>/g) || []).length);
    const scripts = [...page.matchAll(/<script nonce="[^"]*">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    scripts.forEach((s, i) => { try { new vm.Script(s); } catch (e) { failures.push(`${name}: script ${i} does not parse: ${e.message}`); } });
    // Start-up only for the pages no page check drives; the browser page needs a live server (check_browser.js).
    if (['options', 'config', 'bgTasks'].includes(name)) {
      const h = createHarness({ page, name: 'hostile-' + name });
      h.start();
      h.errors.forEach((e) => failures.push(`${name}: start-up: ${e}`));
    }
  }

  // 3. The page checks, whole scenarios, translated. Each must exercise translated markup, or the run proves nothing.
  const totals = [];
  for (const c of ['webview', 'openwork', 'activity_page', 'digest', 'prs_e2e']) {
    const r = watched(c, [path.join(__dirname, `check_${c}.js`)]);
    if (!r) { continue; }
    check(`${c}: the pages were built translated`, r.hostile && r.harnesses > 0);
    check(`${c}: translated text reached the page markup`, r.escaped > 0);
    r.crashes.forEach((e) => failures.push(`${c}: page script failed under translation: ${e}`));
    r.markup.forEach((e) => failures.push(`${c}: ${e}`));
    r.posts.forEach((e) => failures.push(`${c}: translated text posted to the host (the host compares English): ${e.slice(0, 200)}`));
    totals.push(`${c} ${r.harnesses} page runs / ${r.escaped} translated writes`);
  }
  if (!failures.length) { console.log(`check_l10n_hostile OK: 6 controls, ${pages.length} page builders, ${totals.join(', ')}`); }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures.length) { console.error('check_l10n_hostile FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
