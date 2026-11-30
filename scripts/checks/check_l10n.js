// Fails when the translation wiring drifts: a stale English bundle, a literal or unknown manifest string, an unused
// package.nls.json key, or a locale file that is unreadable, has empty text or changes placeholders. A locale file
// that lacks or has extra keys only warns: VS Code shows English for a missing key and never reads an extra one.
const fs = require('fs');
const path = require('path');
const { ROOT, BUNDLE_DIR, BUNDLE_FILE, extract, render } = require('../l10n_extract');
const { REF, readJson, textValues } = require('./manifest_nls');

const errors = [];
const warnings = [];
const bad = (m) => errors.push(m);
// Reported but never blocking: the next translation run settles these.
const warn = (m) => warnings.push(m);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// A value is either the text or the { message, comment } form VS Code also accepts.
const textOf = (v) => (typeof v === 'string' ? v : v && typeof v.message === 'string' ? v.message : '');
// The parts a translation must carry over unchanged: {0} or {name} arguments and $(icon) references.
const marks = (s) => (s.match(/\{\w+\}|\$\([\w~-]+\)/g) || []).sort().join(' ');
const FIX = 'run "npm run l10n:extract"';

/** Reads a flat catalog; reports and returns undefined when it is missing, damaged or not an object. */
function catalog(rel) {
  try {
    const data = readJson(rel);
    if (data && typeof data === 'object' && !Array.isArray(data)) { return data; }
    bad(`${rel} is not a JSON object`);
  } catch (e) { bad(`${rel} cannot be read: ${e.message}`); }
  return undefined;
}

/** Each English key a locale file holds needs text and the same placeholders; key differences only warn. */
function parity(rel, english, sourceName) {
  const loc = catalog(rel);
  if (!loc) { return; }
  for (const k of Object.keys(english)) {
    // English fallback covers an absent key, so new or reworded strings do not block packaging.
    if (!own(loc, k)) { warn(`${rel} is missing the key ${JSON.stringify(k)} of ${sourceName} (English is shown)`); continue; }
    if (!textOf(loc[k]).trim()) { bad(`${rel}: empty text for ${JSON.stringify(k)}`); }
    else if (marks(textOf(loc[k])) !== marks(textOf(english[k]))) { bad(`${rel}: placeholders differ for ${JSON.stringify(k)}`); }
  }
  // Left over from reworded or removed strings; VS Code never looks it up.
  for (const k of Object.keys(loc)) { if (!own(english, k)) { warn(`${rel} has the key ${JSON.stringify(k)}, which ${sourceName} does not have (ignored)`); } }
}

const pkg = readJson('package.json');

// 1. Without this field VS Code loads no bundle and every l10n.t call returns English.
if (pkg.l10n !== BUNDLE_DIR) { bad(`package.json "l10n" must be "${BUNDLE_DIR}"`); }

// 2. The English bundle is exactly what the sources say now.
const { bundle, errors: unreadable, unbuilt } = extract();
// Without a current build the table strings are unknown, so stop before reporting differences that are not real.
if (unbuilt) { console.error('Translation wiring check FAILED:\n - ' + unreadable.join('\n - ')); process.exit(1); }
unreadable.forEach(bad);
const bundleName = path.relative(ROOT, BUNDLE_FILE).replace(/\\/g, '/');
const stored = catalog(bundleName);
if (stored) {
  const missing = Object.keys(bundle).filter((k) => !own(stored, k));
  const extra = Object.keys(stored).filter((k) => !own(bundle, k));
  missing.forEach((k) => bad(`${bundleName} lacks ${JSON.stringify(k)}; ${FIX}`));
  extra.forEach((k) => bad(`${bundleName} holds ${JSON.stringify(k)}, which no source uses; ${FIX}`));
  // Same keys can still differ in value or order (a hand edit). CRLF is ignored: it is a checkout setting, not drift.
  if (!missing.length && !extra.length && fs.readFileSync(BUNDLE_FILE, 'utf8').replace(/\r\n/g, '\n') !== render(bundle)) { bad(`${bundleName} differs from the generated file; ${FIX}`); }
}

// 3. Every manifest string is a %key% with an entry, and every entry is used.
const nls = catalog('package.nls.json');
if (nls) {
  const used = new Set();
  for (const [where, value] of textValues(pkg)) {
    const m = REF.exec(value);
    if (!m) { bad(`package.json ${where} is literal text; use a %key% from package.nls.json`); continue; }
    used.add(m[1]);
    if (!own(nls, m[1])) { bad(`package.json ${where} refers to ${value}, which package.nls.json lacks`); }
  }
  for (const [k, v] of Object.entries(nls)) {
    if (!used.has(k)) { bad(`package.nls.json key "${k}" is not used by package.json`); }
    if (!textOf(v).trim()) { bad(`package.nls.json key "${k}" has no text`); }
  }
}

// 4. Whatever locale files exist match their English file. None existing is allowed.
const locales = [];
if (nls) {
  for (const f of fs.readdirSync(ROOT).filter((n) => /^package\.nls\..+\.json$/.test(n))) { locales.push(f); parity(f, nls, 'package.nls.json'); }
}
const l10nDir = path.dirname(BUNDLE_FILE);
if (fs.existsSync(l10nDir)) {
  // Compared against the generated strings, so a locale file is judged by the sources even if the English bundle is stale.
  for (const f of fs.readdirSync(l10nDir).filter((n) => /^bundle\.l10n\..+\.json$/.test(n))) { locales.push(f); parity(`l10n/${f}`, bundle, bundleName); }
}

if (warnings.length) { console.warn(`Translation wiring warnings (${warnings.length}):\n - ` + warnings.join('\n - ')); }
if (errors.length) { console.error('Translation wiring check FAILED:\n - ' + errors.join('\n - ')); process.exit(1); }
console.log(`Translation wiring check passed: ${Object.keys(bundle).length} bundle strings, ${Object.keys(nls).length} manifest strings, ${locales.length} locale files.`);
