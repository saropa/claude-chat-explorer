/** The Background Tasks page: markup, theme-token styles and the script that draws the rows the host sends. No vscode import. */
import { randomBytes } from 'crypto';
import { RECENT_MS } from './bgTaskScan';
import { BG_STALE_MS } from './bgAgents';
import { fillPlain, localizeHtml, Tr } from './l10nTable';
import { pageStrings } from './pageStrings';
import { BG_TASK_STRINGS } from './stringsBgTasks';

const CSS = `body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;padding:16px 24px;max-width:900px}
h1{font-size:1.4em;font-weight:600;margin:0 0 8px}h2{font-size:1.1em;font-weight:600;margin:20px 0 4px;padding-bottom:4px;border-bottom:1px solid var(--vscode-panel-border)}
.dim{color:var(--vscode-descriptionForeground)}.bar{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:12px 0 4px}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:4px 12px;cursor:pointer;font:inherit}
button:hover{background:var(--vscode-button-hoverBackground)}button:focus,input:focus{outline:1px solid var(--vscode-focusBorder)}button:disabled{opacity:.6;cursor:default}
.row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--vscode-panel-border)}.main{flex:1;min-width:0}
.desc{font-family:var(--vscode-editor-font-family);overflow-wrap:anywhere}.line{margin-top:2px;overflow-wrap:anywhere}
.chip{display:inline-block;border:1px solid var(--vscode-panel-border);border-radius:8px;padding:0 6px;margin-right:6px;font-size:.9em}
.chip.burning,.chip.dead{color:var(--vscode-errorForeground);border-color:var(--vscode-errorForeground)}.chip.stale,.chip.gone{color:var(--vscode-editorWarning-foreground)}
#error{color:var(--vscode-errorForeground)}
[hidden]{display:none!important}.side{display:flex;flex-direction:column;gap:4px;align-items:stretch}
#focustext{font-weight:600;color:var(--vscode-errorForeground)}#notice{display:flex;gap:12px;align-items:center;margin-top:4px}`;

/** Page script. Rows are built with textContent only: commands and titles come from transcripts and are never markup. */
const SCRIPT = `const vs=acquireVsCodeApi();const $=(i)=>document.getElementById(i);
let data=null,focus=null; // focus: {session} limits the list to dead or probably dead tasks ('' = of every session)
const hide=$('hide');hide.checked=!!(vs.getState()||{}).hide;
hide.addEventListener('change',()=>{vs.setState({hide:hide.checked});draw();});
const showGone=$('showgone');showGone.addEventListener('change',()=>draw());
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
if(r.dead){chips.append(chip(L_BG.deadChip,'dead',msgFill(L_BG.deadChipTip,STALE_HOURS)));}
main.append(chips,el('div','line desc',r.desc||L_BG.noDesc),el('div','line',r.project+' · '+(r.title||L_BG.untitled)));
const when=msgFill(L_BG.age,span(now-r.startedAt))+' · '+(r.lastKnown?msgFill(L_BG.lastActivity,span(now-r.lastAt)):L_BG.noActivity);
main.append(el('div','line dim',when),el('div','line dim',tokenText(r)));
let from=!r.inSubagent?L_BG.fromMain:r.owner?msgFill(L_BG.fromSubagent,r.owner):L_BG.fromSubagentUnnamed;
if(r.ownerEnded){from+=' · '+L_BG.ownerEnded;}
if(r.finished){from+=' · '+L_BG.agentFinished;}
if(r.schedule){from+=' · '+msgFill(L_BG.schedule,r.schedule);}
main.append(el('div','line dim',from));
const b=button(L_BG.openChat,()=>{b.disabled=true;b.textContent=L_BG.opening;vs.postMessage({type:'open',id:r.session});});b.dataset.id=r.session;
const side=el('div','side');side.append(b);
// Only a running session process can act on a stop instruction.
if(r.process==='alive'&&!r.dismissed){const s=button(L_BG.copyStop,()=>{s.disabled=true;s.textContent=L_BG.copying;vs.postMessage({type:'stop',key:r.key});});s.dataset.stop=r.key;side.append(s);}
const d=button(r.dismissed?L_BG.restore:L_BG.dismiss,()=>{d.disabled=true;vs.postMessage({type:r.dismissed?'restore':'dismiss',keys:[r.key]});});side.append(d);
box.append(main,side);return box;}
function button(text,click){const b=el('button','',text);b.type='button';b.addEventListener('click',click);return b;}
function draw(){
const list=$('list');list.textContent='';if(!data){return;}
const mine=(r)=>!focus||!focus.session||r.session===focus.session;
const open=data.rows.filter((r)=>!r.dismissed),gone=data.rows.filter((r)=>r.dismissed&&mine(r));
// The filtered list holds exactly the tasks the sidebar counted, so its number matches the one that was clicked.
const scope=focus?open.filter((r)=>r.dead&&mine(r)):open;
$('focusbar').hidden=!focus;$('hidebox').hidden=!!focus;
if(focus){$('focustext').textContent=msgPlural(scope.length,focus.session?L_BG.deadSessionOne:L_BG.deadOne,focus.session?L_BG.deadSessionMany:L_BG.deadMany);}
orphans=scope.filter((r)=>r.process!=='alive'&&r.cost!=='burning').map((r)=>r.key);
const all=$('dismissall');all.hidden=!orphans.length;all.disabled=false;all.textContent=msgFill(L_BG.dismissOrphans,orphans.length);
$('gonebox').hidden=!gone.length;$('gonetext').textContent=msgFill(L_BG.showDismissed,gone.length);
// The checkbox for orphaned tasks does not apply to the filtered list, which is mostly orphaned tasks.
const rows=scope.filter((r)=>focus||!hide.checked||r.process==='alive'||r.cost==='burning');
const now=Date.now();
if(!rows.length){list.append(el('p','dim',focus?L_BG.noDead:scope.length?L_BG.allHidden:L_BG.empty));}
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
else if(m.type==='result'){data=m;$('error').textContent='';
let s=msgFill(L_BG.scanned,new Date(m.at).toLocaleTimeString(),m.files);if(m.unread){s+=' '+msgPlural(m.unread,L_BG.unreadOne,L_BG.unreadMany);}
$('status').textContent=s;draw();}
else if(m.type==='failed'){$('status').textContent='';$('error').textContent=msgFill(L_BG.failed,m.message);}
else if(m.type==='opened'){document.querySelectorAll('button[data-id="'+m.id+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.openChat;});}
else if(m.type==='stopDone'){document.querySelectorAll('button[data-stop="'+m.key+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.copyStop;});}
else if(m.type==='dismissed'||m.type==='restored'){notice(m);}
else if(m.type==='focus'){focus=m.focus;draw();window.scrollTo?.(0,0);}});
vs.postMessage({type:'ready'});`;

/** The page. `tr`: hostTr on the host; default English. */
export function bgTasksHtml(tr: Tr = fillPlain): string {
  const nonce = randomBytes(18).toString('base64url');
  const t = localizeHtml(BG_TASK_STRINGS, tr); // escaped, for the page's own markup
  // The two time limits come from the scanner, so the words and the numbers cannot drift apart.
  const limits = `const RECENT_MIN=${RECENT_MS / 60000},STALE_HOURS=${BG_STALE_MS / 3600000};`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${t.title}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1"><style nonce="${nonce}">${CSS}</style></head><body>
<h1>${t.heading}</h1><p class="dim">${t.intro} ${t.howToStop}</p>
<div class="bar"><button type="button" id="refresh">${t.refresh}</button><button type="button" id="dismissall" hidden></button><label id="hidebox"><input type="checkbox" id="hide"> ${t.hideDead}</label><label id="gonebox" hidden><input type="checkbox" id="showgone"> <span id="gonetext"></span></label></div>
<div id="status" class="dim" role="status">${t.scanning}</div><div id="error" role="alert"></div><div id="notice" role="status"></div>
<div id="focusbar" class="bar" hidden><span id="focustext" role="status"></span><button type="button" id="showall">${t.showAll}</button></div><div id="list"></div>
<script nonce="${nonce}">${pageStrings('bgTasks', tr)}${limits}
${SCRIPT}</script></body></html>`;
}
