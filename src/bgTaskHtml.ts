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
.chip.burning{color:var(--vscode-errorForeground);border-color:var(--vscode-errorForeground)}.chip.stale,.chip.gone{color:var(--vscode-editorWarning-foreground)}
#error{color:var(--vscode-errorForeground)}`;

/** Page script. Rows are built with textContent only: commands and titles come from transcripts and are never markup. */
const SCRIPT = `const vs=acquireVsCodeApi();const $=(i)=>document.getElementById(i);
let data=null;
const hide=$('hide');hide.checked=!!(vs.getState()||{}).hide;
hide.addEventListener('change',()=>{vs.setState({hide:hide.checked});draw();});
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
main.append(chips,el('div','line desc',r.desc||L_BG.noDesc),el('div','line',r.project+' · '+(r.title||L_BG.untitled)));
const when=msgFill(L_BG.age,span(now-r.startedAt))+' · '+(r.lastKnown?msgFill(L_BG.lastActivity,span(now-r.lastAt)):L_BG.noActivity);
main.append(el('div','line dim',when),el('div','line dim',tokenText(r)));
let from=!r.inSubagent?L_BG.fromMain:r.owner?msgFill(L_BG.fromSubagent,r.owner):L_BG.fromSubagentUnnamed;
if(r.ownerEnded){from+=' · '+L_BG.ownerEnded;}
if(r.finished){from+=' · '+L_BG.agentFinished;}
if(r.schedule){from+=' · '+msgFill(L_BG.schedule,r.schedule);}
main.append(el('div','line dim',from));
const b=el('button','',L_BG.openChat);b.type='button';b.dataset.id=r.session;
b.addEventListener('click',()=>{b.disabled=true;b.textContent=L_BG.opening;vs.postMessage({type:'open',id:r.session});});
const side=el('div');side.append(b);box.append(main,side);return box;}
function draw(){
const list=$('list');list.textContent='';if(!data){return;}
const rows=data.rows.filter((r)=>!hide.checked||r.process==='alive'||r.cost==='burning');
if(!rows.length){list.append(el('p','dim',data.rows.length?L_BG.allHidden:L_BG.empty));return;}
const now=Date.now();
const groups=[[L_BG.burningGroup,(r)=>r.cost==='burning'],[L_BG.aliveGroup,(r)=>r.cost!=='burning'&&r.process==='alive'],[L_BG.goneGroup,(r)=>r.cost!=='burning'&&r.process!=='alive']];
for(const [name,test] of groups){const g=rows.filter(test);if(!g.length){continue;}
list.append(el('h2','',name+' ('+msgPlural(g.length,L_BG.countOne,L_BG.countMany)+')'));g.forEach((r)=>list.append(row(r,now)));}}
window.addEventListener('message',(e)=>{const m=e.data;
if(m.type==='progress'){$('status').textContent=msgFill(L_BG.scanningCount,m.done,m.total);}
else if(m.type==='result'){data=m;$('error').textContent='';
let s=msgFill(L_BG.scanned,new Date(m.at).toLocaleTimeString(),m.files);if(m.unread){s+=' '+msgPlural(m.unread,L_BG.unreadOne,L_BG.unreadMany);}
$('status').textContent=s;draw();}
else if(m.type==='failed'){$('status').textContent='';$('error').textContent=msgFill(L_BG.failed,m.message);}
else if(m.type==='opened'){document.querySelectorAll('button[data-id="'+m.id+'"]').forEach((b)=>{b.disabled=false;b.textContent=L_BG.openChat;});}});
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
<div class="bar"><button type="button" id="refresh">${t.refresh}</button><label><input type="checkbox" id="hide"> ${t.hideDead}</label></div>
<div id="status" class="dim" role="status">${t.scanning}</div><div id="error" role="alert"></div><div id="list"></div>
<script nonce="${nonce}">${pageStrings('bgTasks', tr)}${limits}
${SCRIPT}</script></body></html>`;
}
