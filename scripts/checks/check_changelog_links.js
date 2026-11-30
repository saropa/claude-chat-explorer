// Guards the saropa.com backlinks. Fails the build when:
//  - a "## " heading in CHANGELOG.md or CHANGELOG_HISTORY.md is not followed by exactly one blank line;
//  - a released heading is not laid out as: blank, intro paragraph ending in the link, blank; that
//    is, the intro is missing, or the link is missing, wrong, repeated or not at the end of the
//    intro (the link shares the intro's line so a release opens with one compact line);
//  - a file's header history link is gone, or an Unreleased section carries a release link;
//  - the two files stop linking to each other, share a release, the history file has an Unreleased
//    section, or .vscodeignore no longer leaves the history file out of the package;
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
// What cannot be intro text is also defined once, in publish.py, which writes the layout.
const notProse = /^NOT_PROSE = re\.compile\(r"(.+)"\)\r?$/m.exec(fs.readFileSync(path.join(ROOT, 'scripts', 'publish.py'), 'utf8'));
if (!notProse) { console.error('check_changelog_links FAILED: NOT_PROSE not found in scripts/publish.py'); process.exit(1); }
const NOT_PROSE = new RegExp(notProse[1]);
/** True for a line that can belong to a release intro. */
const isProse = (line) => typeof line === 'string' && line !== '' && !NOT_PROSE.test(line);

/** True when the version already has a git tag, which means it is released. */
const tagged = (v) => {
  try { return execFileSync('git', ['tag', '--list', 'v' + v], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== ''; } catch (e) { return false; }
};

/** Read one changelog; HTML comments are blanked, not removed, because they show example links.
 *  The environment variable lets the guard run against a sample file, as in check_guards.js. */
const load = (name, env, other) => {
  const text = fs.readFileSync(process.env[env] || path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
  const lines = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, '')).split('\n');
  const releases = [];
  lines.forEach((line, i) => {
    const m = /^##\s+\[?(\d+\.\d+\.\d+[^\]\s]*)\]?/.exec(line);
    if (m) { releases.push({ version: m[1], at: i }); }
  });
  return { name, other, lines, releases };
};
const current = load('CHANGELOG.md', 'CCS_CHANGELOG', 'CHANGELOG_HISTORY.md');
const history = load('CHANGELOG_HISTORY.md', 'CCS_CHANGELOG_HISTORY', 'CHANGELOG.md');
const all = current.releases.concat(history.releases);
// Over both files: an older major keeps its archive link even once it has moved to the history file.
const newestMajor = Math.max(0, ...all.map((r) => parseInt(r.version, 10)));

for (const { name, other, lines, releases } of [current, history]) {
  const fail = (m) => bad(name + ': ' + m);
  if (!lines.includes('Full release history: <' + PAGE + '>')) { fail('the header "Full release history" link is missing or changed'); }
  // A relative link: GitHub follows it, and vsce rewrites it to the GitHub copy when packaging.
  if (!lines.some((l) => l.includes('](' + other + ')'))) { fail('the link to ' + other + ' is missing'); }

  // Every "## " heading (Unreleased and "Older releases" included) is set off from what follows by
  // exactly one blank line, so this runs over all headings, not only the linked releases.
  lines.forEach((line, i) => {
    if (line.startsWith('## ') && (lines[i + 1] !== '' || lines[i + 2] === '')) { fail(line + ': exactly one blank line must follow the heading'); }
  });
  if (!releases.length) { fail('no release heading found'); }

  releases.forEach(({ version, at }, n) => {
    // The intro starts two lines down: the heading's blank line (checked above) separates them.
    // It is written by hand, so it is required even of an entry that is not tagged yet.
    let end = at + 2;
    while (isProse(lines[end])) { end++; }
    if (end === at + 2) { fail('## ' + version + ': a short intro sentence must follow the blank line below the heading, above the saropa.com link'); }
    else if (lines[end] !== '' && lines[end] !== undefined) { fail('## ' + version + ': a blank line must follow the intro'); return; }
    // A link alone below the intro is the older two-line layout, or a second copy of the link.
    // Checked before the untagged exemption: it is wrong whether or not the entry is released.
    if (end > at + 2 && (lines[end + 1] || '').startsWith('[saropa.com](')) { fail('## ' + version + ': the saropa.com link belongs at the end of the intro line, not on its own line'); return; }
    // The newest entry without a tag is not released yet: publish.py writes its link during the
    // release, and a dry run (which writes nothing) still has to package. Never true of history.
    if (name === current.name && n === 0 && !tagged(version)) { return; }
    const major = parseInt(version, 10);
    const anchor = '#v' + version.replace(/[^0-9A-Za-z]+/g, '-');
    const allowed = major === 0 ? [PAGE + '0.x/' + anchor] : [PAGE + anchor];
    // An older major may also point straight at its archive page.
    if (major > 0 && major < newestMajor) { allowed.push(PAGE + major + '.x/' + anchor); }
    // Without an intro there is no line for the link to end; the missing intro is already
    // reported, so it is not also reported as a missing link.
    if (end === at + 2) { return; }
    // The link closes the intro's last line, after one space and some intro text. Exactly one
    // changelog link is allowed in the paragraph, so a stale second anchor cannot ship.
    const intro = lines.slice(at + 2, end);
    const last = intro[intro.length - 1];
    const count = intro.join('\n').split('[saropa.com](' + PAGE).length - 1;
    const ends = allowed.some((url) => {
      const suffix = ' [saropa.com](' + url + ')';
      return last.endsWith(suffix) && last.slice(0, -suffix.length).trim() !== '';
    });
    if (!ends || count !== 1) { fail('## ' + version + ': the intro line must end with exactly one [saropa.com](' + allowed[0] + ')'); }
  });
}

const open = current.lines.findIndex((l) => /^##\s+\[?unreleased/i.test(l));
if (open >= 0) {
  for (let i = open + 1; i < current.lines.length && !current.lines[i].startsWith('## '); i++) {
    // Either on its own line or inline in the intro paragraph; bullets may mention the page.
    const line = current.lines[i];
    if (line.startsWith('[saropa.com](') || (isProse(line) && line.includes('[saropa.com](' + PAGE))) { bad('the Unreleased section must not carry a release link'); break; }
  }
}
if (history.lines.some((l) => /^##\s+\[?unreleased/i.test(l))) { bad('CHANGELOG_HISTORY.md must not have an Unreleased section'); }
all.map((r) => r.version).filter((v, i, list) => list.indexOf(v) !== i).forEach((v) => bad('## ' + v + ' appears more than once across the two changelogs'));
if (!fs.readFileSync(path.join(ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/).includes('CHANGELOG_HISTORY.md')) { bad('.vscodeignore must list CHANGELOG_HISTORY.md'); }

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
console.log('check_changelog_links OK: ' + all.length + ' release headings in two files' + (tested ? ', publish.py link tests passed' : ', publish.py link tests SKIPPED'));
