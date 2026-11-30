/** Claude Code configuration check: facts and deterministic findings for ~/.claude and the project. Pure; the file reader is injected. */
import { fillPlain, msgPlural, Tr } from './l10nTable';
import { CONFIG_STRINGS } from './stringsPanels';

export type Category = 'bloat' | 'duplication' | 'redundancy' | 'gaps' | 'opportunities' | 'risks';
export type Severity = 'info' | 'warn' | 'high';
export interface Fact { label: string; value: string; }
// `text` and Fact entries come out in the language of the translator given to analyse(); `md` is always English.
/** md is a secret-free version of text (no permission arguments or CLAUDE.md line text) used for the Copy-for-AI Markdown. */
export interface Finding { category: Category; severity: Severity; text: string; md?: string; }
export interface Level { facts: Fact[]; findings: Finding[]; }
export interface ConfigReport { global: Level; project?: Level; }
/** read: file text or undefined when missing. list: entry names or undefined when the folder is missing. */
export interface Reader { read(p: string): string | undefined; list(p: string): string[] | undefined; real?(p: string): string | undefined; }

export const BLOAT_WARN = 20_000, BLOAT_INFO = 10_000, RETENTION_RISK_DAYS = 365;
const SUBDIRS = ['rules', 'skills', 'agents', 'commands'];
const BROAD = new Set(['*', 'bash', 'bash(*)', 'bash(:*)', 'bash(**)', 'edit', 'write', 'webfetch']);
const j = (a: string, b: string) => a.replace(/[\\/]+$/, '') + '/' + b;

/** Tool name of a permission entry: the text before "(". */
const tool = (a: string) => a.split('(')[0];
const kb = (n: number, tr: Tr) => tr(CONFIG_STRINGS.size, (n / 1024).toFixed(1));
const dup = (a: string[]) => [...new Set(a.filter((x, i) => a.indexOf(x) !== i))];
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The retention period in days, with the length in years once it reaches one. */
export function retentionText(days: number, tr: Tr = fillPlain): string {
  const y = days / 365;
  if (days < 365) { return tr(CONFIG_STRINGS.days, days); }
  // Whole strings for exactly one year and for several, so each language can inflect them.
  return y === 1 ? tr(CONFIG_STRINGS.daysOneYear, days) : tr(CONFIG_STRINGS.daysYears, days, Number.isInteger(y) ? y : y.toFixed(1));
}

interface Ctx { r: Reader; dir: string; project: boolean; lv: Level; allow: string[]; byFile: Record<string, string[]>; rules: string[]; tr: Tr; }

function readSettings(c: Ctx, file: string): void {
  const t = c.r.read(j(c.dir, file)), tr = c.tr;
  if (t === undefined) { return; }
  c.lv.facts.push({ label: file, value: kb(t.length, tr) });
  let s: Record<string, unknown>;
  try { s = obj(JSON.parse(t)); } catch { c.lv.findings.push({ category: 'risks', severity: 'warn', text: tr(CONFIG_STRINGS.invalidJson, file) }); return; }
  const perm = obj(s.permissions), allow = strs(perm.allow), deny = strs(perm.deny);
  c.allow.push(...allow);
  c.byFile[file] = allow;
  for (const d of deny) { if (allow.includes(d)) { c.lv.findings.push({ category: 'redundancy', severity: 'warn', text: tr(CONFIG_STRINGS.allowAndDeny, file, d), md: file + ': a ' + tool(d) + ' entry is both allowed and denied; the allow entry has no effect.' }); } }
  for (const a of allow) { if (BROAD.has(a.trim().toLowerCase())) { c.lv.findings.push({ category: 'risks', severity: 'high', text: tr(CONFIG_STRINGS.broadAllow, file, a), md: file + ': a very broad ' + tool(a) + ' allow entry approves every matching action without asking.' }); } }
  const hooks = Object.keys(obj(s.hooks)), mcp = Object.keys(obj(s.mcpServers)), env = Object.keys(obj(s.env));
  if (allow.length || deny.length) { c.lv.facts.push({ label: tr(CONFIG_STRINGS.permissionsLabel, file), value: tr(CONFIG_STRINGS.permissionsValue, allow.length, deny.length, strs(perm.ask).length) }); }
  if (hooks.length) { c.lv.facts.push({ label: tr(CONFIG_STRINGS.hooksLabel, file), value: hooks.join(', ') }); }
  if (mcp.length) { c.lv.facts.push({ label: tr(CONFIG_STRINGS.mcpLabel, file), value: mcp.join(', ') }); }
  if (env.length) { c.lv.facts.push({ label: tr(CONFIG_STRINGS.envLabel, file), value: env.join(', ') }); }
  if (s.cleanupPeriodDays !== undefined) {
    const d = s.cleanupPeriodDays;
    if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) {
      c.lv.facts.push({ label: 'cleanupPeriodDays', value: JSON.stringify(d) });
      c.lv.findings.push({ category: 'risks', severity: 'warn', text: tr(CONFIG_STRINGS.retentionInvalid, String(JSON.stringify(d))) });
    } else {
      c.lv.facts.push({ label: 'cleanupPeriodDays', value: retentionText(d, tr) });
      if (d > RETENTION_RISK_DAYS) { c.lv.findings.push({ category: 'risks', severity: d >= 3650 ? 'high' : 'warn', text: tr(CONFIG_STRINGS.retentionLong, retentionText(d, tr)) }); }
    }
  }
}

function readDirs(c: Ctx): void {
  for (const n of SUBDIRS) {
    const e = c.r.list(j(c.dir, n));
    if (e === undefined) { continue; }
    const items = n === 'rules' ? e.filter((x) => x.toLowerCase().endsWith('.md')) : e;
    c.lv.facts.push({ label: n + '/', value: msgPlural(items.length, c.tr(CONFIG_STRINGS.entryOne), c.tr(CONFIG_STRINGS.entryMany)) });
    if (!items.length) { c.lv.findings.push({ category: 'redundancy', severity: 'info', text: c.tr(CONFIG_STRINGS.emptyDir, n) }); }
    if (n === 'rules') { c.rules = items; }
  }
}

function claudeMd(c: Ctx, path: string, label: string): void {
  const t = c.r.read(path), tr = c.tr;
  if (t === undefined) {
    // One whole sentence per level; the label is a file path and is not translated.
    c.lv.findings.push({ category: 'gaps', severity: 'info', text: tr(c.project ? CONFIG_STRINGS.noProjectMd : CONFIG_STRINGS.noPersonalMd, label) });
    return;
  }
  c.lv.facts.push({ label, value: msgPlural(t.split('\n').length, tr(CONFIG_STRINGS.sizeLinesOne), tr(CONFIG_STRINGS.sizeLinesMany), kb(t.length, tr)) });
  if (t.length > BLOAT_WARN) { c.lv.findings.push({ category: 'bloat', severity: 'warn', text: tr(CONFIG_STRINGS.mdOver, label, kb(t.length, tr), kb(BLOAT_WARN, tr)) }); }
  else if (t.length > BLOAT_INFO) { c.lv.findings.push({ category: 'bloat', severity: 'info', text: tr(CONFIG_STRINGS.mdTrim, label, kb(t.length, tr)) }); }
  const d = dup(t.split('\n').map((l) => l.trim()).filter((l) => l.length > 20));
  if (d.length) { c.lv.findings.push({ category: 'duplication', severity: 'info', text: msgPlural(d.length, tr(CONFIG_STRINGS.repeatsOne), tr(CONFIG_STRINGS.repeatsMany), label, d[0].slice(0, 80)), md: label + ' repeats ' + d.length + ' line(s).' }); }
}

function level(r: Reader, dir: string, project: boolean, mdPath: string, mdLabel: string, extra: string[], tr: Tr): Ctx {
  const c: Ctx = { r, dir, project, lv: { facts: [], findings: [] }, allow: [], byFile: {}, rules: [], tr };
  claudeMd(c, mdPath, mdLabel);
  readSettings(c, 'settings.json');
  readSettings(c, 'settings.local.json');
  for (const f of extra) { const t = r.read(f); if (t !== undefined) { c.lv.facts.push({ label: f.split('/').pop() ?? f, value: kb(t.length, tr) }); } }
  readDirs(c);
  for (const a of dup(c.allow)) {
    const where = Object.keys(c.byFile).filter((f) => c.byFile[f].includes(a));
    const src = where.length > 1 ? 'settings.json and settings.local.json' : 'twice in ' + where[0]; // English, for md only
    const text = where.length > 1 ? tr(CONFIG_STRINGS.allowedTwiceFiles, a) : tr(CONFIG_STRINGS.allowedTwiceSame, a, where[0]);
    c.lv.findings.push({ category: 'duplication', severity: 'info', text, md: 'A ' + tool(a) + ' permission is allowed more than once (' + src + ').' });
  }
  return c;
}

/** The finding for a setup with no allow rules at all. A function, so the text is translated per run. */
const noAllow = (tr: Tr): Finding => ({ category: 'opportunities', severity: 'info', text: tr(CONFIG_STRINGS.noAllow) });
const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const sameDir = (r: Reader, a: string, b: string) => norm(a) === norm(b) || (r.real !== undefined && r.real(a) !== undefined && r.real(a) === r.real(b));

/** home is the ~/.claude folder; projectRoot is the workspace folder, if any. `tr`: language of facts and findings (default English). */
export function analyse(r: Reader, home: string, projectRoot?: string, tr: Tr = fillPlain): ConfigReport {
  const g = level(r, home, false, j(home, 'CLAUDE.md'), '~/.claude/CLAUDE.md', [], tr);
  const pdir = j(projectRoot ?? '', '.claude');
  if (!projectRoot) { if (!g.allow.length) { g.lv.findings.push(noAllow(tr)); } return { global: g.lv }; }
  if (sameDir(r, home, pdir)) { if (!g.allow.length) { g.lv.findings.push(noAllow(tr)); } return { global: g.lv }; }
  const p = level(r, pdir, true, j(projectRoot, 'CLAUDE.md'), 'CLAUDE.md', [j(projectRoot, '.mcp.json')], tr);
  for (const a of new Set(p.allow.filter((x) => g.allow.includes(x)))) { p.lv.findings.push({ category: 'duplication', severity: 'info', text: tr(CONFIG_STRINGS.allowedBoth, a), md: 'A ' + tool(a) + ' permission is allowed in both global and project settings.' }); }
  if (!g.allow.length && !p.allow.length) { g.lv.findings.push(noAllow(tr)); }
  for (const n of p.rules.filter((x) => g.rules.includes(x))) { p.lv.findings.push({ category: 'duplication', severity: 'warn', text: tr(CONFIG_STRINGS.ruleBoth, n) }); }
  return { global: g.lv, project: p.lv };
}
