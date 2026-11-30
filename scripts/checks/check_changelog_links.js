// Guards the saropa.com backlinks. Fails the build when:
//  - a CHANGELOG "## " heading is not followed by exactly one blank line;
//  - a released heading lacks its link line (below that blank line) plus a blank line, or the link is wrong;
//  - the header history link is gone, or an Unreleased section carries a release link;
//  - the link functions of scripts/publish.py fail check_publish_links.py (needs Python 3.10+).
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const errors = [];
const bad = (m) => errors.push(m);

// publish.py writes the links, so the base URL is read from it rather than repeated here.
const found = /^CHANGELOG_URL = "([^"]+)"/m.exec(fs.readFileSync(path.join(ROOT, 'scripts', 'publish.py'), 'utf8'));
if (!found) { console.error('check_changelog_links FAILED: CHANGELOG_URL not found in scripts/publish.py'); process.exit(1); }
const PAGE = found[1];

// CCS_CHANGELOG lets the guard run against a sample file, as in check_guards.js.
const text = fs.readFileSync(process.env.CCS_CHANGELOG || path.join(ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
// HTML comments are blanked, not removed: the maintenance comment shows an example link.
const lines = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, '')).split('\n');

if (!lines.includes('Full release history: <' + PAGE + '>')) { bad('the header "Full release history" link is missing or changed'); }

/** True when the version already has a git tag, which means it is released. */
const tagged = (v) => {
  try { return execFileSync('git', ['tag', '--list', 'v' + v], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== ''; } catch (e) { return false; }
};

// Every "## " heading (Unreleased and "Before x.y.z" included) is set off from what follows by
// exactly one blank line, so this runs over all headings, not only the linked releases.
lines.forEach((line, i) => {
  if (line.startsWith('## ') && (lines[i + 1] !== '' || lines[i + 2] === '')) { bad(line + ': exactly one blank line must follow the heading'); }
});

const releases = [];
lines.forEach((line, i) => {
  const m = /^##\s+\[?(\d+\.\d+\.\d+[^\]\s]*)\]?/.exec(line);
  if (m) { releases.push({ version: m[1], at: i }); }
});
if (!releases.length) { bad('no release heading found'); }
const newestMajor = Math.max(0, ...releases.map((r) => parseInt(r.version, 10)));

releases.forEach(({ version, at }, n) => {
  // The newest entry without a tag is not released yet: publish.py writes its link during the
  // release, and a dry run (which writes nothing) still has to package.
  if (n === 0 && !tagged(version)) { return; }
  const major = parseInt(version, 10);
  const anchor = '#v' + version.replace(/[^0-9A-Za-z]+/g, '-');
  const allowed = major === 0 ? [PAGE + '0.x/' + anchor] : [PAGE + anchor];
  // An older major may also point straight at its archive page.
  if (major > 0 && major < newestMajor) { allowed.push(PAGE + major + '.x/' + anchor); }
  // The link sits two lines down: the heading's blank line (checked above) separates them.
  if (!allowed.some((url) => lines[at + 2] === '[saropa.com](' + url + ')')) { bad('## ' + version + ': [saropa.com](' + allowed[0] + ') must follow the blank line below the heading'); }
  else if (lines[at + 3] !== '') { bad('## ' + version + ': a blank line must follow the saropa.com link'); }
});

const open = lines.findIndex((l) => /^##\s+\[?unreleased/i.test(l));
if (open >= 0) {
  for (let i = open + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
    if (lines[i].startsWith('[saropa.com](')) { bad('the Unreleased section must not carry a release link'); break; }
  }
}

// The publish.py tests. Packaging does not otherwise need Python, so a machine without it
// gets a visible warning instead of a failed build. Each candidate is probed first because
// "python3" on Windows can be the Store stub, which runs nothing.
const candidates = [process.env.PYTHON && [process.env.PYTHON], ['python3'], ['python'], ['py', '-3']].filter(Boolean);
const python = candidates.find(([cmd, ...pre]) => spawnSync(cmd, [...pre, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'], { stdio: 'ignore' }).status === 0);
let tested = false;
if (!python) { console.warn('check_changelog_links WARNING: no Python 3.10+ found; the publish.py link tests did not run'); }
else {
  const [cmd, ...pre] = python;
  const res = spawnSync(cmd, [...pre, path.join(__dirname, 'check_publish_links.py')], { cwd: ROOT, encoding: 'utf8' });
  tested = res.status === 0;
  if (!tested) { bad('publish.py link tests failed:\n' + (res.stdout || '') + (res.stderr || '')); }
}

if (errors.length) { console.error('check_changelog_links FAILED (' + errors.length + ')'); errors.forEach((e) => console.error('  - ' + e)); process.exit(1); }
console.log('check_changelog_links OK: ' + releases.length + ' release headings linked' + (tested ? ', publish.py link tests passed' : ', publish.py link tests SKIPPED'));
