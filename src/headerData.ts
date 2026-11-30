/** Data behind the title-bar Search tips and Sort commands, shared by the extension host and the webview script. */
import { HEADER_STRINGS as H } from './stringsSidebar';

/** Query prefixes parseQuery understands, one example each: [group heading, [[what it finds, example]]]. */
export const TIPS: [string, [string, string][]][] = [
  [H.tipsFilesGit, [[H.tipTouchedFile, 'file:app.ts'], [H.tipEditedFile, 'edited:app.ts'], [H.tipCommand, 'cmd:"npm test"'], [H.tipSha, 'sha:3028413'], [H.tipPr, 'pr:123'], [H.tipBranch, 'branch:main']]],
  [H.tipsNarrow, [[H.tipTag, 'tag:review'], [H.tipLast, 'last:25'], [H.tipFrom, 'from:agent']]],
  // digest: searches the stored session digests only (goal, decisions, files, references, left open).
  [H.tipsDigests, [[H.tipDigest, 'digest:pricing']]],
];

/** Sort choices: [key, label]. Keys must match SORTS in msgOpts. */
export const SORT_LIST: [string, string][] = [['score', H.sortScore], ['time', H.sortTime], ['title', H.sortTitle], ['length', H.sortLength], ['cost', H.sortCost], ['context', H.sortContext]];
