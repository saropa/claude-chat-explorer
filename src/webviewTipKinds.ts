/** Webview script: the content of each tooltip kind, built only when a tooltip is shown. Shares top-level scope with webviewJs. */
export const TIP_KINDS_JS = String.raw`
const TIP_CAP=600;
function tcap(s){return s.length>TIP_CAP?s.slice(0,TIP_CAP)+'…':s;}
function tmark(s,rg){const c=s.length>TIP_CAP,t=c?s.slice(0,TIP_CAP):s;return marked(t,rg.filter(g=>g[1]<=t.length))+(c?'…':'');}
function kv(rows){return '<dl>'+rows.filter(x=>x[1]!==''&&x[1]!=null).map(x=>'<dt>'+esc(x[0])+'</dt><dd>'+x[1]+'</dd>').join('')+'</dl>';}
function tipStatic(t){const a=tcap(t).split('\n');return '<b>'+esc(a[0])+'</b>'+a.slice(1).map(x=>'<p class="tsm">'+esc(x)+'</p>').join('');}
function dotTip(d){const s=L_SIDEBAR,w=d.win==='this'?L_SHARED.winThis:d.win==='other'?L_SHARED.winOther:'';
/* keyed by the English state codes; H is the short heading, M the sentence under it */
const H={running:s.dotRunning,waiting:s.dotWaiting,unread:s.dotUnread,background:s.dotBackground,idle:s.dotIdle};
const M={running:s.dotRunningMore,waiting:s.dotWaitingMore,unread:s.dotUnreadMore,background:s.dotBackgroundMore,idle:s.dotIdleMore};
const all=[d.s].concat(d.also||[]);
return all.map(k=>H[k]||s.dotIdle).join(' + ')+'\n'+all.map(k=>M[k]||'').filter(Boolean).join(' ')+(w?'\n'+w:'');}
function tipTitle(r){const now=Date.now(),s=L_SIDEBAR,c=r.cost>0?(r.cost<0.01?esc(L_SHARED.costUnderCent):'$'+r.cost.toFixed(2)):'';
return '<b>'+esc(tcap(r.title))+'</b>'+kv([[s.tipProject,esc(r.project||'')],[s.tipActive,esc(agoLong(r.last,now))],[s.tipDate,esc(full(r.last))],[s.statMessages,r.msgs],[s.statActiveFor,r.last>r.first?esc(durText(r.first,r.last)):''],[s.statFilesEdited,r.edited||''],[s.statSize,esc(sizeText(r.size))],[s.statCost,c],[s.statModels,esc((r.models||[]).join(', '))]])
+(r.title.length>TIP_CAP?'<p class="nt">'+esc(msgFill(s.titleCut,TIP_CAP))+'</p>':'');}
function tipTime(r){const now=Date.now();return '<b>'+esc(msgFill(L_SIDEBAR.latestMatchHead,agoLong(r.snipAt,now)))+'</b>'+kv([[L_SIDEBAR.matchAt,esc(full(r.snipAt))],[L_SIDEBAR.sessionActive,esc(agoLong(r.last,now))]]);}
function srcOf(x){return x.sub!==undefined?msgFill(L_SIDEBAR.subagentSource,x.sub||L_SIDEBAR.subagent):(x.role==='user'?L_SIDEBAR.you:L_SIDEBAR.agent);}
function tipSnip(r){const now=Date.now(),src=r.snipSub!==undefined?msgFill(L_SIDEBAR.subagentSource,r.snipSub||L_SIDEBAR.subagent)+(r.snipDesc?' · '+r.snipDesc:''):(r.snipRole==='user'?L_SIDEBAR.you:r.snipRole?L_SIDEBAR.agent:L_SIDEBAR.latestMatch);
return '<b>'+esc(tcap(src))+'</b>'+(r.snipAt?'<p class="tsm">'+esc(agoLong(r.snipAt,now))+' · '+esc(full(r.snipAt))+'</p>':'')+'<p class="q">'+tmark(r.snippet,r.ranges)+'</p>';}
function tipItem(r,el){const e=ex[r.id],g=e&&mgroups(r,e).find(x=>x.i===+el.dataset.i);if(!g)return '';const now=Date.now(),it=g.it;
const lab=x=>srcOf(x)+(x.desc?' · '+x.desc:'');
const head=g.n.length>1?'<b>'+esc(sameN(g.n.length))+'</b>'+kv(g.n.map(x=>[agoShort(x.ts,now),esc(lab(x))])):'<b>'+esc(tcap(lab(it)))+'</b><p class="tsm">'+esc(agoLong(it.ts,now))+' · '+esc(full(it.ts))+'</p>';
return head+'<p class="q">'+tmark(it.snippet,it.ranges)+'</p><p class="nt">'+esc(L_SIDEBAR.clickToResume)+'</p>';}
function tipKind(k,el){const row=el.closest('.r'),r=row&&resOf(row.dataset.id);if(!r)return '';
if(k==='title')return tipTitle(r);if(k==='count')return '<b>'+esc(msgPlural(r.msgs,L_SHARED.messagesOne,L_SHARED.messagesMany))+'</b>';
if(k==='time')return tipTime(r);if(k==='snipsub')return '<b>'+esc(msgFill(L_SIDEBAR.subagentNamed,r.snipSub||L_SIDEBAR.subagent))+'</b><p class="tsm">'+esc(r.snipDesc||'')+'</p>';
if(k==='snip')return tipSnip(r);if(k==='touch')return tipTouch(r);if(k==='item')return tipItem(r,el);return '';}
`;
