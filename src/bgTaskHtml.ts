/** The Background Tasks page: markup, theme-token styles and the script that draws the rows the host sends. No vscode import. */
import { randomBytes } from 'crypto';
import { RECENT_MS } from './bgTaskScan';
import { BG_STALE_MS } from './bgAgents';
import { idLines } from './bgTaskIds';
import { usageLines } from './bgTaskUsageLines';
import { fillPlain, localizeHtml, Tr } from './l10nTable';
import { pageStrings } from './pageStrings';
import { WARN } from './webviewDead';
import { BG_TASK_STRINGS } from './stringsBgTasks';

const CSS = `body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;padding:16px 24px;max-width:900px}
h1{font-size:1.4em;font-weight:600;margin:0 0 8px}h2{font-size:1.1em;font-weight:600;margin:20px 0 4px;padding-bottom:4px;border-bottom:1px solid var(--vscode-panel-border)}
.dim{color:var(--vscode-descriptionForeground)}.bar{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:12px 0 4px}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:4px 12px;cursor:pointer;font:inherit}
button:hover{background:var(--vscode-button-hoverBackground)}button:focus,input:focus{outline:1px solid var(--vscode-focusBorder)}button:disabled{opacity:.6;cursor:default}
.row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--vscode-panel-border)}.main{flex:1;min-width:0}
.desc{font-family:var(--vscode-editor-font-family);overflow-wrap:anywhere}.line{margin-top:2px;overflow-wrap:anywhere}
.chip{display:inline-block;border:1px solid var(--vscode-panel-border);border-radius:8px;padding:0 6px;margin-right:6px;font-size:.9em}
.chip.burning{color:var(--vscode-errorForeground);border-color:var(--vscode-errorForeground)}
/* Probably dead is a warning, not an error: the logs cannot prove the task ended, so it uses the theme's warning color. */
.chip.dead{color:var(--vscode-editorWarning-foreground);border-color:var(--vscode-editorWarning-foreground)}.chip.stale,.chip.gone{color:var(--vscode-editorWarning-foreground)}
/* Identifiers: small, monospace and selectable so they can be copied by hand; the Copy details button copies them all. */
.ids{margin-top:4px;font-size:.9em}.ids summary{cursor:pointer;color:var(--vscode-descriptionForeground)}
.ids div{font-family:var(--vscode-editor-font-family);overflow-wrap:anywhere;user-select:text;margin-top:2px}
/* Usage lines keep their indent (connections, per-process lines); a failed reading uses the warning color. */
.usage div{white-space:pre-wrap}.usage.failed{color:var(--vscode-editorWarning-foreground)}.ids button{margin-top:6px}
/* Kill is a caution, not an error: it uses the same warning pair as the sidebar's dead task button (WARN, one place). */
button.warn{${WARN}}button.warn:hover{filter:brightness(1.15)}.note{color:var(--vscode-editorWarning-foreground)}
#error{color:var(--vscode-errorForeground)}
[hidden]{display:none!important}.side{display:flex;flex-direction:column;gap:4px;align-items:stretch}
#focustext{font-weight:600;color:var(--vscode-editorWarning-foreground)}#notice{display:flex;gap:12px;align-items:center;margin-top:4px}`;

/** Page script. Rows are built with textContent only: commands and titles come from transcripts and are never markup. */
const SCRIPT = `const vs=acquireVsCodeApi();const $=(i)=>document.getElementById(i);
let data=null,focus=null,allP=false,scope=''; // focus: {session} limits the list to dead or probably dead tasks ('' = of every session); allP: tasks of every project, not only this window's
const idLines=__IDLINES__;
const usageLines=__USAGELINES__;
// Usage readings by task key. Asked for only on a user action (expanding Details or Refresh usage): nothing here repeats on a timer.
const usageData={};
function fillUsage(key){document.querySelectorAll('div[data-usage="'+key+'"]').forEach((box)=>{const u=usageData[key];box.textContent='';box.classList.toggle('failed',!!u&&u.state==='failed');if(u){usageLines(u,L_BG,msgFill).forEach((t)=>box.append(el('div','',t)));}});
document.querySelectorAll('button[data-refreshusage="'+key+'"]').forEach((b)=>{b.disabled=!!usageData[key]&&usageData[key].state==='sampling';});}
function askUsage(key){usageData[key]={state:'sampling'};fillUsage(key);vs.postMessage({type:'usage',key});}
const WHY={exited:L_BG.whyExited,reused:L_BG.whyReused,earlier:L_BG.whyEarlier,earlierUnverified:L_BG.whyEarlierUnverified,noFile:L_BG.whyNoFile,stale:L_BG.whyStale};
// Why a running task has no Kill button; an agent, monitor or scheduled job runs inside the Claude process and cannot be killed from outside.
function killNote(r){const k=r.kill||{};return k.state==='notShell'?L_BG.killNoteAgent:k.state==='notVerified'?L_BG.killNoteNotVerified:k.state==='noSnapshot'?L_BG.killNoteNoSnapshot:k.state==='noCommand'?L_BG.killNoteNoCommand:k.state==='noMatch'?L_BG.killNoteNoMatch:k.state==='ambiguous'?msgFill(L_BG.killNoteAmbiguous,(k.pids||[]).length):'';}
const hide=$('hide');hide.checked=!!(vs.getState()||{}).hide;
hide.addEventListener('change',()=>{vs.setState({hide:hide.checked});draw();});
const showGone=$('showgone');showGone.addEventListener('change',()=>draw());
// The scope switch: the current project by default; the count in the heading follows it.
$('allprojects').addEventListener('change',()=>{allP=$('allprojects').checked;draw();});
$('showall').addEventListener('click',()=>{focus=null;vs.postMessage({type:'showAll'});draw();});
// The tasks "Dismiss all orphaned" would take: those in view whose process is gone, never one that is using tokens.
let orphans=[];
$('dismissall').addEventListener('click',()=>{$('dismissall').disabled=true;vs.postMessage({type:'dismiss',keys:orphans});});
$('refresh').addEventListener('click',()=>{$('status').textContent=L_BG.scanning;vs.postMessage({type:'refresh'});});
function el(tag,cls,text){const e=document.createElement(tag);if(cls){e.className=cls;}if(text!==undefined){e.textContent=text;}return e;}
function span(ms){const m=Math.max(0,Math.floor(ms/60000));return m<60?msgFill(L_BG.minutes,m):m<2880?msgFill(L_BG.hours,Math.floor(m/60)):msgFill(L_BG.days,Math.floor(m/1440));}
function chip(text,cls,tip){const e=el('span','chip '+cls,text);if(tip){e.title=tip;}return e;}
function tokenText(r){const n=(v)=>v.toLocaleString();
if(r.kind==='shell'){return L_BG.shellTokens;}
if(r.kind==='cron'){return L_BG.cronTokens;}
if(!r.tokens){return L_BG.noLogTokens;}
const used=r.tokens.io+r.tokens.cache>0;
if(r.kind==='monitor'){return used?msgFill(L_BG.monitorTokens,RECENT_MIN,n(r.tokens.io),n(r.tokens.cache)):msgFill(L_BG.monitorNoTokens,RECENT_MIN);}
return used?msgFill(L_BG.tokens,RECENT_MIN,n(r.tokens.io),n(r.tokens.cache)):msgFill(L_BG.noTokens,RECENT_MIN);}
function row(r,now){
const box=el('div','row'),main=el('div','main');
const chips=el('div');
chips.append(chip({shell:L_BG.kindShell,agent:L_BG.kindAgent,monitor:L_BG.kindMonitor,cron:L_BG.kindCron}[r.kind],''));
chips.append(r.cost==='burning'?chip(L_BG.burning,'burning'):chip(r.cost==='idle'?L_BG.idle:L_BG.unknownCost,''));
const tip=r.process==='alive'?L_BG.aliveTip:r.process==='earlier'?L_BG.earlierTip:L_BG.deadTip;
chips.append(chip(r.process==='alive'?L_BG.alive:L_BG.dead,r.process==='alive'?'':'gone',r.durable?tip+' '+L_BG.durableTip:tip));
if(r.stale){chips.append(chip(L_BG.stale,'stale',msgFill(L_BG.staleTip,STALE_HOURS)));}
// "Dead" has positive evidence (see the reason in its tooltip); "Probably dead" only lacks any sign of life.
if(r.dead){chips.append(chip(r.deadness==='dead'?L_BG.deadSure:L_BG.deadChip,'dead',WHY[r.why]||msgFill(L_BG.deadChipTip,STALE_HOURS)));}
main.append(chips,el('div','line desc',r.desc||L_BG.noDesc),el('div','line',r.project+' · '+(r.title||L_BG.untitled)));
const when=msgFill(L_BG.age,span(now-r.startedAt))+' · '+(r.lastKnown?msgFill(L_BG.lastActivity,span(now-r.lastAt)):L_BG.noActivity);
main.append(el('div','line dim',when),el('div','line dim',tokenText(r)));
let from=!r.inSubagent?L_BG.fromMain:r.owner?msgFill(L_BG.fromSubagent,r.owner):L_BG.fromSubagentUnnamed;
if(r.ownerEnded){from+=' · '+L_BG.ownerEnded;}
if(r.finished){from+=' · '+L_BG.agentFinished;}
if(r.schedule){from+=' · '+msgFill(L_BG.schedule,r.schedule);}
main.append(el('div','line dim',from));
// The key lets the host find the row (and so its transcript) without trusting a path from the page.
const b=button(L_BG.openChat,()=>{b.disabled=true;b.textContent=L_BG.opening;vs.postMessage({type:'open',id:r.session,key:r.key});});b.dataset.id=r.session;
const side=el('div','side');side.append(b);
// Only a running session process can act on a stop instruction.
if(r.process==='alive'&&!r.dismissed){const s=button(L_BG.copyStop,()=>{s.disabled=true;s.textContent=L_BG.copying;vs.postMessage({type:'stop',key:r.key});});s.dataset.stop=r.key;side.append(s);}
// Kill only with exactly one verified process found; the host checks again and asks before ending anything.
if(r.kill&&r.kill.state==='ready'&&r.process==='alive'&&!r.dismissed){const k=button(L_BG.killTask,()=>{k.disabled=true;k.textContent=L_BG.killing;vs.postMessage({type:'kill',key:r.key});});k.className='warn';k.title=L_BG.killReadyTip;k.dataset.kill=r.key;side.append(k);}
else if(r.process==='alive'&&!r.dismissed){const n=killNote(r);if(n){main.append(el('div','line note',n));}}
const d=button(r.dismissed?L_BG.restore:L_BG.dismiss,()=>{d.disabled=true;vs.postMessage({type:r.dismissed?'restore':'dismiss',keys:[r.key]});});side.append(d);
// Identifiers behind a fold so the main lines stay short; each is its own selectable line.
if(r.id){const ids=el('details','ids');ids.append(el('summary','',L_BG.detailsSummary));idLines(r,L_BG,msgFill).forEach((t)=>ids.append(el('div','',t)));
// Usage: read when the fold is opened by the user or Refresh usage is pressed; a redraw shows the last reading again.
const use=el('div','usage');use.dataset.usage=r.key;ids.append(use);
const ru=button(L_BG.refreshUsage,()=>askUsage(r.key));ru.dataset.refreshusage=r.key;ids.append(ru);fillUsage(r.key);
ids.addEventListener('toggle',()=>{if(ids.open){askUsage(r.key);}});main.append(ids);
const c=button(L_BG.copyDetails,()=>{c.disabled=true;c.textContent=L_BG.copyingDetails;vs.postMessage({type:'copyDetails',key:r.key});});c.dataset.details=r.key;side.append(c);}
box.append(main,side);return box;}
function button(text,click){const b=el('button','',text);b.type='button';b.addEventListener('click',click);return b;}
function draw(){
const list=$('list');list.textContent='';if(!data){return;}
const mine=(r)=>!focus||!focus.session||r.session===focus.session;
// Scope first: another project's tasks stay out of every count and list unless "All projects" is on.
const inScope=(r)=>allP||r.current;
const open=data.rows.filter((r)=>!r.dismissed&&inScope(r)),gone=data.rows.filter((r)=>r.dismissed&&mine(r)&&inScope(r));
$('scopetext').textContent=allP?L_BG.scopeAll:scope?msgFill(L_BG.scopeProject,scope):L_BG.scopeNoProject;
// The filtered list holds exactly the tasks the sidebar counted, so its number matches the one that was clicked.
const scoped=focus?open.filter((r)=>r.dead&&mine(r)):open;
$('focusbar').hidden=!focus;$('hidebox').hidden=!!focus;
// The heading names its scope: "in <project>", "in all projects", or "in this session" (a session lies inside one project).
if(focus){const n=scoped.length;$('focustext').textContent=focus.session?msgPlural(n,L_BG.deadSessionOne,L_BG.deadSessionMany):allP?msgPlural(n,L_BG.deadOneAll,L_BG.deadManyAll):msgPlural(n,L_BG.deadOneIn,L_BG.deadManyIn,scope||L_BG.noProjectName);}
orphans=scoped.filter((r)=>r.process!=='alive'&&r.cost!=='burning').map((r)=>r.key);
const all=$('dismissall');all.hidden=!orphans.length;all.disabled=false;all.textContent=msgFill(L_BG.dismissOrphans,orphans.length);
$('gonebox').hidden=!gone.length;$('gonetext').textContent=msgFill(L_BG.showDismissed,gone.length);
// The checkbox for orphaned tasks does not apply to the filtered list, which is mostly orphaned tasks.
const rows=scoped.filter((r)=>focus||!hide.checked||r.process==='alive'||r.cost==='burning');
const now=Date.now();
if(!rows.length){list.append(el('p','dim',focus?L_BG.noDead:scoped.length?L_BG.allHidden:L_BG.empty));}
const groups=[[L_BG.burningGroup,(r)=>r.cost==='burning'],[L_BG.aliveGroup,(r)=>r.cost!=='burning'&&r.process==='alive'],[L_BG.goneGroup,(r)=>r.cost!=='burning'&&r.process!=='alive']];
for(const [name,test] of groups){const g=rows.filter(test);if(g.length){section(list,name,g,now);}}
if(showGone.checked&&gone.length){section(list,L_BG.dismissedGroup,gone,now);list.append(button(L_BG.restoreAll,()=>vs.postMessage({type:'restore',keys:gone.map((r)=>r.key)})));}}
function section(list,name,rows,now){list.append(el('h2','',name+' ('+msgPlural(rows.length,L_BG.countOne,L_BG.countMany)+')'));rows.forEach((r)=>list.append(row(r,now)));}
// Confirms a dismiss or restore; a dismiss also offers the way back.
function notice(m){const box=$('notice'),done=m.type==='dismissed';box.textContent='';
box.append(el('span','',msgPlural(m.keys.length,done?L_BG.dismissedOne:L_BG.restoredOne,done?L_BG.dismissedMany:L_BG.restoredMany)));
if(done){box.append(button(L_BG.undo,()=>vs.postMessage({type:'restore',keys:m.keys})));}}
window.addEventListener('message',(e)=>{const m=e.data;
if(m.type==='progress'){$('status').textContent=msgFill(L_BG.scanningCount,m.done,m.total);}
else if(m.type==='result'){data=m;scope=m.scope||'';$('error').textContent='';
let s=msgFill(L_BG.scanned,new Date(m.at).toLocaleTimeString(),m.files);if(m.unread){s+=' '+msgPlural(m.unread,L_BG.unreadOne,L_BG.unreadMany);}
$('status').textContent=s;draw();}
else if(m.type==='failed'){$('status').textContent='';$('error').textContent=msgFill(L_BG.failed,m.message);}
else if(m.type==='opened'){document.querySelectorAll('button[data-id="'+m.id+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.openChat;});}
else if(m.type==='killDone'){document.querySelectorAll('button[data-kill="'+m.key+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.killTask;});}
else if(m.type==='stopDone'){document.querySelectorAll('button[data-stop="'+m.key+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.copyStop;});}
else if(m.type==='usageState'){usageData[m.key]={state:m.state,message:m.message,view:m.view};fillUsage(m.key);}
else if(m.type==='dismissed'||m.type==='restored'){notice(m);}
else if(m.type==='detailsDone'){document.querySelectorAll('button[data-details="'+m.key+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.copyDetails;});}
else if(m.type==='focus'){focus=m.focus;scope=m.scope||scope;allP=false;$('allprojects').checked=false;draw();window.scrollTo?.(0,0);}});
vs.postMessage({type:'ready'});`;

/** The page. The id function is inserted as source (a function replacer, so no "$" in it is read as a pattern). `tr`: hostTr on the host; default English. */
export function bgTasksHtml(tr: Tr = fillPlain): string {
  const nonce = randomBytes(18).toString('base64url');
  const t = localizeHtml(BG_TASK_STRINGS, tr); // escaped, for the page's own markup
  // The two time limits come from the scanner, so the words and the numbers cannot drift apart.
  const limits = `const RECENT_MIN=${RECENT_MS / 60000},STALE_HOURS=${BG_STALE_MS / 3600000};`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${t.title}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1"><style nonce="${nonce}">${CSS}</style></head><body>
<h1>${t.heading}</h1><p class="dim">${t.intro} ${t.howToStop}</p>
<div class="bar"><button type="button" id="refresh">${t.refresh}</button><label id="allbox"><input type="checkbox" id="allprojects"> ${t.allProjects}</label><span id="scopetext" class="dim" role="status"></span><button type="button" id="dismissall" hidden></button><label id="hidebox"><input type="checkbox" id="hide"> ${t.hideDead}</label><label id="gonebox" hidden><input type="checkbox" id="showgone"> <span id="gonetext"></span></label></div>
<div id="status" class="dim" role="status">${t.scanning}</div><div id="error" role="alert"></div><div id="notice" role="status"></div>
<div id="focusbar" class="bar" hidden><span id="focustext" role="status"></span><button type="button" id="showall">${t.showAll}</button></div><div id="list"></div>
<script nonce="${nonce}">${pageStrings('bgTasks', tr)}${limits}
${SCRIPT.replace('__IDLINES__', () => idLines.toString()).replace('__USAGELINES__', () => usageLines.toString())}</script></body></html>`;
}
