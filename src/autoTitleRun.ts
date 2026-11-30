/** Names this project's live sessions in the background: reads only the head and tail of a transcript, appends a custom-title, remembers what it did. */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { projectsRoot } from './files';
import { Done, buildTitle, mergeRules, parseRules, planTitle, prune, safeAppend, scanPrompts } from './autoTitle';
import { promptData } from './regenTitles';
import { generate } from './regenTitlesRun';

import { AUTO_FALLBACK_KEY, AUTO_KEY, autoTitleOn } from './autoTitleFlag';

/** The one reader of the auto-title switch: the user's setting if set, else the flag stored in the extension. */
export function autoTitleNow(state: vscode.Memento): boolean {
  const explicit = vscode.workspace.getConfiguration().inspect(AUTO_KEY);
  return autoTitleOn(explicit?.workspaceValue ?? explicit?.globalValue, state.get(AUTO_FALLBACK_KEY));
}

const KEY = 'saropaChats.autoTitleDone';
const KEEP = 500;
const MISS_MS = 30000, HAIKU_MS = 30000;

export class AutoTitler {
  private running = false;
  private readonly files = new Map<string, string>();
  private readonly misses = new Map<string, number>(); // id -> when locate last failed
  private readonly size = new Map<string, number>(); // file size at the last look: unchanged means nothing new to read

  // `ownDir`: true for a transcript folder of this window's project; no other folder is ever read or written.
  constructor(private readonly state: vscode.Memento, private readonly log: (where: string, e: unknown) => void, private readonly wrote: (id: string, title: string) => void, private readonly ownDir: (dir: string) => boolean) {}

  /** A watcher poll finished. Never blocks it: one pass at a time, and none when the setting is off. */
  onLive(ids: Iterable<string>): void {
    const cfg = vscode.workspace.getConfiguration('saropaChats');
    if (this.running || !autoTitleNow(this.state)) { return; }
    this.running = true;
    void this.pass([...ids], cfg).catch((e) => this.log('autoTitle', e)).finally(() => { this.running = false; });
  }

  private async locate(id: string): Promise<string | undefined> {
    const known = this.files.get(id);
    // Checked again on a cached path: the workspace folders can change while the window is open.
    if (known && this.ownDir(path.basename(path.dirname(known)))) { return known; }
    if (Date.now() - (this.misses.get(id) ?? 0) < MISS_MS) { return undefined; }
    const root = projectsRoot();
    let dirs: fs.Dirent[] = [];
    try { dirs = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return undefined; }
    for (const d of dirs.filter((x) => x.isDirectory() && this.ownDir(x.name))) { // a copy of the id under another project is left alone
      const f = path.join(root, d.name, id + '.jsonl');
      try { await fs.promises.access(f); this.files.set(id, f); return f; } catch { /* not in this folder */ }
    }
    this.misses.set(id, Date.now());
    return undefined;
  }

  private async pass(ids: string[], cfg: vscode.WorkspaceConfiguration): Promise<void> {
    const rules = mergeRules(parseRules(cfg.get('emojiRules')), cfg.get('emojiRulesReplaceDefaults') === true);
    const haiku = cfg.get('autoTitle.useHaiku') === true;
    const all = { ...this.state.get<Record<string, Done>>(KEY, {}) };
    let dirty = false;
    for (const id of ids) {
      if ((all[id]?.n ?? 0) >= 3) { continue; }
      const file = await this.locate(id);
      if (!file) { continue; }
      try {
        const size = (await fs.promises.stat(file)).size;
        if (this.size.get(id) === size) { continue; }
        const info = await scanPrompts(file);
        this.size.set(id, info.size);
        const plan = planTitle({ prompts: info.prompts, custom: info.custom }, all[id]);
        if (plan.skip) { if (plan.final) { all[id] = { n: 3, t: '' }; dirty = true; } continue; }
        let title = buildTitle(plan.prompts, rules);
        // Hard 30s cap for the whole background call (generate stops retrying once the signal fires).
        if (haiku && title) { title = await generate(promptData(plan.prompts), AbortSignal.timeout(HAIKU_MS)).catch(() => title); }
        if (!title) { continue; }
        if (!(await safeAppend(file, title, id, all[id]?.t))) { all[id] = { n: 3, t: '' }; dirty = true; continue; }
        this.size.delete(id);
        delete all[id]; // re-insert last so pruning keeps active sessions
        all[id] = { n: plan.final ? 3 : Math.max(1, plan.prompts.length), t: title };
        dirty = true;
        this.wrote(id, title);
      } catch (e) { this.files.delete(id); this.log('autoTitle ' + id, e); }
    }
    if (dirty) {
      prune(all, ids, KEEP);
      await this.state.update(KEY, all);
    }
  }
}
