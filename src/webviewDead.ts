/**
 * Sidebar part for dead or probably dead background tasks: the red button above the session list and the red count on
 * each session row that owns such a task. Both open the Background Tasks tab. No vscode import.
 */
import { localizeHtml, Tr } from './l10nTable';
import { BG_TASK_STRINGS } from './stringsBgTasks';

/** Message names between this page part and the host: one place, so the two sides cannot drift apart. */
export const DEAD_MSG = { counts: 'deadTasks', show: 'showDeadTasks' } as const;

/* The status bar error pair is the theme's solid red with a readable foreground; the border keeps the shape visible in
   high contrast themes, where the background can be transparent. */
const RED = 'background:var(--vscode-statusBarItem-errorBackground);color:var(--vscode-statusBarItem-errorForeground);border:1px solid var(--vscode-contrastBorder,transparent);cursor:pointer;font:inherit';

export const DEAD_CSS = `
#deadw{flex:none;padding:0 8px 6px}
#deadw[hidden]{display:none}
#deadb{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:4px 8px;border-radius:2px;${RED}}
#deadb svg,.dtc svg{flex:none;width:14px;height:14px}
#deadt{min-width:0;overflow-wrap:anywhere}
.dtc{display:inline-flex;align-items:center;gap:3px;flex:none;padding:0 6px 0 4px;border-radius:9px;line-height:14px;font-variant-numeric:tabular-nums;${RED}}
#deadb:hover,.dtc:hover{filter:brightness(1.15)}
#deadb:focus-visible,.dtc:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
`;

/** The button's markup, hidden until the host reports at least one such task. `tr` translates its tooltip. */
export function deadHtml(tr: Tr): string {
  const t = localizeHtml(BG_TASK_STRINGS, tr);
  return `<div id="deadw" hidden><button type="button" id="deadb" title="${t.deadButtonTip}"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"><path d="M8 2l6.500 11.500h-13zM8 6.500v3.200M8 11.600v.4"/></svg><span id="deadt" role="status"></span></button></div>`;
}

/* Shares top-level scope with webviewJs and comes before it, so the counts exist at the first render. */
export const DEAD_JS = `
let deadBy={};
/* New counts from the host: the button hides at zero, and the rows are redrawn for their own counts */
function deadSet(d){deadBy=d.sessions||{};const n=d.total||0;document.getElementById('deadw').hidden=!n;
document.getElementById('deadt').textContent=n?msgPlural(n,L_BG.deadOne,L_BG.deadMany):'';rerender();}
/* The red count of one session row; nothing for a session without such a task */
function deadBadge(id){const n=deadBy[id];if(!n)return '';const t=esc(msgPlural(n,L_BG.deadSessionOne,L_BG.deadSessionMany));
return '<button type="button" class="dtc" data-a="dead" aria-label="'+t+'" data-tip="'+t+'">'+WARN_SVG+n+'</button>';}
document.getElementById('deadb').addEventListener('click',()=>vs.postMessage({type:'${DEAD_MSG.show}'}));
`;
