// A hostile pseudo-translation for the page checks. No locale file ships, so without this every translated path runs only
// with English text, which has no quotes, backslashes or markup and never reorders its placeholders. This module turns
// every English default translator (fillPlain) into a translator whose output holds all of those, and, when loaded with
// `node -r` and CCS_L10N_HOSTILE_OUT set, records what the page checks' stub DOM received so check_l10n_hostile.js can
// judge it. Not a check itself (no check_ prefix), so the check runners skip it.
const fs = require('fs');
const path = require('path');

const OUT = process.env.CCS_OUT || path.join(__dirname, '..', '..', 'out');

/** A tag no page writes on its own: seen raw in markup, it can only be translated text that skipped escaping. */
const MARK = '<x-l10n>';

// Every character class that has broken translated pages elsewhere: both quotes (attributes, JS literals), a backslash
// (JS literals, JSON), a backtick and "${" (template literals), "</script>" (ends a script block), markup, an entity that
// must not be decoded, "$&" (String.replace patterns) and a newline (single-line literals, attribute layout).
const PREFIX = '\u00ab"\'\\`${x}</script>' + MARK + '&amp;$&\n';

/**
 * The translation of one English entry: the prefix, the English words, then the placeholders in reverse order. A real
 * language moves its arguments, so code that assumes {0} comes first, or that cuts the text at a placeholder, shows here.
 */
function translate(s) {
  if (typeof s !== 'string') { return s; }
  const holes = s.match(/\{\d+\}/g) || [];
  // Each placeholder is kept exactly once (as a real translation must), only its position changes.
  return PREFIX + s.replace(/\{\d+\}/g, '#') + (holes.length ? ' ' + holes.reverse().join(' ') : '') + '\u00bb';
}

/** The translator form (text plus arguments), filled like vscode.l10n.t fills a translated string. */
function hostileTr(s, ...args) {
  // The function form of replace keeps "$&" inside an argument literal, as msgFill does.
  return translate(s).replace(/\{(\d+)\}/g, (m, k) => (args[Number(k)] === undefined ? m : String(args[Number(k)])));
}

/** Problems in one piece of markup: translated text that reached it unescaped, or escaped twice (shown as "&lt;"). */
function markupProblems(html) {
  const out = [];
  if (typeof html !== 'string') { return out; }
  if (html.includes(MARK)) { out.push('unescaped translation in markup'); }
  // Escaped once is "&lt;x-l10n" (some page escapers leave ">"); escaped twice the reader sees the entity text itself.
  if (html.includes('&amp;lt;x-l10n')) { out.push('translation escaped twice in markup'); }
  return out;
}

/** Makes every default translator hostile. Must run before the page modules are required by the check. */
function installTranslator() {
  const table = require(path.join(OUT, 'l10nTable.js'));
  // Compiled defaults read exports.fillPlain / l10nTable_1.fillPlain at call time, so one assignment reaches them all.
  table.fillPlain = hostileTr;
}

/** Watches the stub DOM of webview_harness.js and writes what it saw to `outFile` when the check process exits. */
function installWatch(outFile) {
  const harnesses = [];
  const markup = [];
  // Writes that carried correctly escaped translated text: proof the run reached the translated markup paths at all.
  let escaped = 0;
  const note = (where, html) => {
    if (typeof html === 'string' && html.includes('&lt;x-l10n')) { escaped++; }
    for (const p of markupProblems(html)) { markup.push(`${p} (${where}): ${String(html).slice(0, 160)}`); }
  };
  globalThis.__ccsWatchHarness = (h) => harnesses.push(h);
  globalThis.__ccsWatchEl = (el) => {
    // innerHTML is replaced by an accessor so every write is seen, not only the last one.
    let html = el.innerHTML;
    Object.defineProperty(el, 'innerHTML', { get: () => html, set: (v) => { note(`innerHTML of #${el.id || '?'}`, v); html = v; }, enumerable: true, configurable: true });
    const adj = el.insertAdjacentHTML;
    el.insertAdjacentHTML = function (pos, v) { note(`insertAdjacentHTML on #${el.id || '?'}`, v); return adj.call(this, pos, v); };
  };
  // The page checks stop at the first failed section with process.exit(1). Their English assertions fail here by design,
  // so exit only records the code: the later sections still run and their pages are still exercised.
  const realExit = process.exit.bind(process);
  process.exit = (code) => { process.exitCode = code; };
  // A check that keeps a server or timer alive would never end without its exit call; the record is written on the way out.
  process.on('beforeExit', () => realExit(process.exitCode));
  process.on('exit', () => {
    // An assertion of the page check expects English, so only exceptions, console.error and window errors count here.
    const crashes = harnesses.flatMap((h) => h.errors).filter((e) => !/: expected output missing$/.test(e));
    // A post that carries translated text is a host message holding display text, which the host may compare as English.
    const posts = harnesses.flatMap((h) => h.posted).map((p) => JSON.stringify(p)).filter((s) => s.includes('\u00ab'));
    const pages = harnesses.map((h) => h.page).filter((p) => typeof p === 'string');
    fs.writeFileSync(outFile, JSON.stringify({ harnesses: harnesses.length, crashes: [...new Set(crashes)], markup: [...new Set(markup)], posts: [...new Set(posts)], escaped, hostile: pages.some((p) => p.includes('\u00ab')) }));
  });
}

// Loaded with `node -r` by check_l10n_hostile.js: the variable names the file that receives the record.
if (process.env.CCS_L10N_HOSTILE_OUT) {
  installTranslator();
  installWatch(process.env.CCS_L10N_HOSTILE_OUT);
}

module.exports = { MARK, PREFIX, translate, hostileTr, markupProblems, installTranslator };
