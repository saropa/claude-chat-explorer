// Shared reading of package.json with its package.nls.json strings, for the checks that assert on manifest text.
// package.json holds %key% placeholders, so a check that wants the English wording must resolve them first.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

// Manifest fields VS Code shows to the user. "name" is shown only under contributes.views.
const TEXT_FIELDS = new Set(['title', 'shortTitle', 'contextualTitle', 'category', 'label', 'contents', 'placeholder', 'description', 'markdownDescription', 'deprecationMessage', 'markdownDeprecationMessage', 'displayName', 'altText']);
// Fields holding a list of shown strings.
const LIST_FIELDS = new Set(['enumDescriptions', 'markdownEnumDescriptions', 'enumItemLabels']);
// Setting values: text inside them is data, not interface wording.
const DATA_FIELDS = new Set(['default', 'examples', 'enum', 'const']);
// Top-level fields shown in the Extensions view and the store listing.
const TOP_FIELDS = ['displayName', 'description'];

/** A whole-string %key% reference; group 1 is the key. */
const REF = /^%([^%]+)%$/;

/** Parses a JSON file at a path relative to `root`. */
const readJson = (rel, root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

/** Every user-facing string of a manifest as [location, value]. */
function textValues(pkg) {
  const found = TOP_FIELDS.filter((k) => typeof pkg[k] === 'string').map((k) => [k, pkg[k]]);
  const walk = (node, where, inViews) => {
    if (Array.isArray(node)) { node.forEach((x, i) => walk(x, `${where}[${i}]`, inViews)); return; }
    if (!node || typeof node !== 'object') { return; }
    for (const [key, value] of Object.entries(node)) {
      if (DATA_FIELDS.has(key)) { continue; }
      const here = `${where}.${key}`;
      if (typeof value === 'string' && (TEXT_FIELDS.has(key) || (inViews && key === 'name'))) { found.push([here, value]); }
      else if (LIST_FIELDS.has(key) && Array.isArray(value)) { value.forEach((x, i) => found.push([`${here}[${i}]`, x])); }
      // A setting or property may itself be named "title" or "description"; its value is then an object to walk.
      else { walk(value, here, inViews || (where === 'contributes' && key === 'views')); }
    }
  };
  walk(pkg.contributes, 'contributes', false);
  // The workspace-trust and virtual-workspace explanations sit outside "contributes" but are shown too.
  walk(pkg.capabilities, 'capabilities', false);
  return found;
}

/** package.json as VS Code shows it in English: every %key% replaced. A key with no entry throws. */
function resolvedManifest(root = ROOT) {
  const nls = readJson('package.nls.json', root);
  const fill = (node) => {
    if (Array.isArray(node)) { return node.map(fill); }
    if (node && typeof node === 'object') { return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v)])); }
    const m = typeof node === 'string' ? REF.exec(node) : null;
    if (!m) { return node; }
    // Failing here keeps a check from passing against a raw %key%.
    if (!Object.prototype.hasOwnProperty.call(nls, m[1])) { throw new Error(`package.nls.json has no key "${m[1]}"`); }
    return nls[m[1]];
  };
  return fill(readJson('package.json', root));
}

module.exports = { REF, readJson, textValues, resolvedManifest };
