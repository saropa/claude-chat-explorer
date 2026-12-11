/** Webview layout: fills the panel, one scroll region, and width tiers for rows and controls. */
export const T = {
  compact: '(max-width:259px)',
  medium: '(min-width:260px) and (max-width:520px)',
  wide: '(min-width:521px)',
  xwide: '(min-width:901px)',
};

const COMPACT = `
.rc .gi,.rc .pj{display:none}`;

const XWIDE = `
.rh{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr);grid-template-rows:auto auto 1fr;column-gap:8px}
.rh>*{grid-column:1/-1}
.rh>.hd{grid-column:1;grid-row:1}
.rh>.mt{grid-column:1;grid-row:2;align-self:start}
.rh>.chips{grid-column:1;grid-row:3}`;

/** One tier rule set as a container query on the results region, plus a media-query fallback. */
export function tier(cond: string, css: string): string {
  return `@container res ${cond}{${css}}\n@supports not (container-type:inline-size){@media ${cond}{${css}}}\n`;
}

const BASE = String.raw`
html{height:100%;overflow:hidden}
body{box-sizing:border-box;height:100%;display:flex;flex-direction:column;overflow-x:hidden;overflow-y:auto}
#hdr{flex:none;min-width:0}
#sm,#smb{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
#sm.shut{flex:none}
#sb{flex:none;padding:0 8px}
#smb>.top{flex:none}
#frow{flex:none}
.clr:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
#smb[hidden]{display:none}
/* Block, not flex (same reason as #acth): a bare text node in a flex box never shrinks, so the label ran under the three-dot button in a narrow sidebar; as a block it ends in an ellipsis. */
#smh{display:block;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;padding:2px 8px;margin:4px 0 6px;font:inherit;border:none;background:transparent;cursor:pointer;color:var(--vscode-descriptionForeground)} /* margin and font match the Account & Usage header so all three section headers look alike */
#smh>.chev{display:inline-block;vertical-align:middle;margin-right:4px} /* replaces the flex gap of the old layout */
#smh[aria-expanded=true]>.chev{transform:rotate(90deg)}
#smh:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
/* The header buttons' wrappers never shrink, so in a narrow sidebar the label gives way (ellipsis) first and the gear and three-dot buttons keep their full hit area. */
#acthr>.pw,#smhr>.pw{flex:none}
#res{flex:1 1 auto;min-height:80px;overflow-x:hidden;overflow-y:auto;container-type:inline-size;container-name:res;overflow-wrap:anywhere}
.sl,.gh{min-width:0}
.sl>span:not(.pill),.gh>span:not(.pill){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pill{white-space:nowrap}
.r,.rh,.hd,.ex,.s,.mt{min-width:0}
.mt{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;padding:1px 8px 4px 10px;overflow:hidden} /* 10px = the title's left edge now that the dot no longer takes the first 14px */
.pst{flex:none;line-height:16px;font-size:14px;color:var(--vscode-charts-yellow,var(--vscode-foreground))}
.mp{flex:none;min-width:18px;box-sizing:border-box;padding:0 6px;border-radius:9px;line-height:16px;text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.rc{display:flex;align-items:center;flex:none;gap:var(--rg);max-width:60%} /* gap from --rg (webviewCss :root): --rw adds the same value, so the hover offsets track it */
.hg{display:inline-flex;flex:none;color:var(--vscode-descriptionForeground)}
.hg svg{width:12px;height:12px}
.mt .pj{flex:0 1 auto;min-width:0;max-width:40%;line-height:16px}
.rh>.chips{display:flex;flex-wrap:wrap;max-width:none;overflow:visible;padding:0 8px 3px 10px}
.rh>.chips:empty{display:none}
.chip{max-width:100%;min-width:0;white-space:normal;overflow-wrap:anywhere}
.fi{overflow-wrap:anywhere}
.gp{min-width:0}
@media (max-width:199px){
.opts{right:1px}
.clr{right:70px}
.opts .opt{width:16px}
input[type=text]{padding-right:90px}
}
`;

export const LAYOUT_CSS = BASE + tier(T.compact, COMPACT) + tier(T.xwide, XWIDE);

/** Webview script: relative time text, meta line and the active-query body flag. */
export const LAYOUT_JS = String.raw`
function agoLong(ms,now){const m=Math.floor(Math.max(0,now-ms)/60000);
const t=L_SIDEBAR;if(m<1)return t.justNow;
/* each unit carries its own whole singular and plural sentence, so a language can inflect and reorder them */
const u=m<60?[m,t.agoMinuteOne,t.agoMinuteMany]:m<1440?[Math.floor(m/60),t.agoHourOne,t.agoHourMany]:m<43200?[Math.floor(m/1440),t.agoDayOne,t.agoDayMany]:m<525600?[Math.floor(m/43200),t.agoMonthOne,t.agoMonthMany]:[Math.floor(m/525600),t.agoYearOne,t.agoYearMany];
return msgPlural(u[0],u[1],u[2]);}
function hitN(r){return r.hits>9999?nf(9999)+'+':nf(r.hits);}
function msgTxt(r){return r.msgs?msgPlural(r.msgs,L_SHARED.messagesOne,L_SHARED.messagesMany):'';}
function agoShort(ms,now){const m=Math.floor(Math.max(0,now-ms)/60000),t=L_SIDEBAR;if(m<1)return L_SHARED.now;const d=Math.floor(m/1440);
const u=m<60?[m,t.minOne,t.minMany]:m<1440?[Math.floor(m/60),t.hrOne,t.hrMany]:d<7?[d,t.dayOne,t.dayMany]:d<30?[Math.floor(d/7),t.wkOne,t.wkMany]:d<365?[Math.floor(d/30),t.moOne,t.moMany]:[Math.floor(d/365),t.yrOne,t.yrMany];
return msgPlural(u[0],u[1],u[2]);}
/* the compact form is the shared short age, so rows, the web list and the status page read alike */
function agoCompact(ms,now){return shortAgo(ms,now);}
function timeText(ms,now,latest){const a=agoLong(ms,now);
return '<span class="tm" role="img" aria-label="'+esc(msgFill(latest?L_SIDEBAR.latestMatchAgo:L_SIDEBAR.activeAgo,a))+'" data-tip="'+(latest?'k:time':esc(a+'\n'+full(ms)))+'">'+esc(agoCompact(ms,now))+'</span>';}
const CHART_SVG='<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M3 13V8M8 13V3M13 13V6"/></svg>';
function hugeIcon(r){const h=esc(L_SIDEBAR.hugeSession);return statusesOf(r,pins.has(r.id),Date.now(),(dots[r.id]||{}).s).includes('huge')?'<span class="hg" role="img" aria-label="'+h+'" data-tip="'+h+'">'+CHART_SVG+'</span>':'';}
/* Folder glyph for the project marker, same 16px stroke style as the other row icons. */
const FOLDER_SVG='<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V11.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/></svg>';
/* The project name used to render as text, which the 25% max-width squeezed into unreadable stubs ("tr...", "li..."). An icon never truncates; the full name moves into the tooltip (label, then the folder name on its own line) and into aria-label so screen readers still get it. */
function projectIcon(r){const n=esc(r.project);return '<span class="pj" role="img" aria-label="'+esc(L_SIDEBAR.projectFolder)+': '+n+'" data-tip="'+esc(L_SIDEBAR.projectFolder)+'\n'+n+'">'+FOLDER_SVG+'</span>';}
/* An open row hides the details (project, time, git) because the expanded panel shows them, but keeps the ring slot so the status dot stays visible now that it no longer sits at the row's left. */
/* The file icon sits just before the slot, on open rows too, so what a file search matched is never hidden. */
function rcHtml(r,op,now){if(op)return '<span class="rc">'+touchIcon(r)+slotHtml(r)+'</span>';const q=r.hits>0,dc=decorated(r);
return '<span class="rc">'+(all.checked&&r.project?projectIcon(r):'')+pinStar(r)
+(dc?gitIcon(r)+hugeIcon(r):'')+dgMark(r)+timeText(stamp(r),now,q&&!!r.snipAt)+touchIcon(r)+slotHtml(r)+'</span>';} /* slot last: a fixed-width column at the far right so rings and dots line up across rows; dgMark: the digest marker shows on every row that has a digest, decorated or not */
function pinStar(r){const p=esc(L_SIDEBAR.pinned);return pins.has(r.id)?'<span class="pst" role="img" aria-label="'+p+'" data-tip="'+p+'">★</span>':'';}
/* the meta line holds the dead task count and the subagent pill, so a row with neither gets no extra line */
function metaHtml(r,now){const q=r.hits>0,sp=q&&r.snipSub!==undefined?saPill(r.snipSub,'k:snipsub'):'',dt=deadBadge(r.id);
if(!sp&&!dt)return '';
return '<div class="mt">'+dt+sp+'</div>';}
function qSync(){document.body.classList.toggle('qa',!!q.value.trim());deadSync();} /* deadSync: the dead task button hides the moment a search is typed */
/* Collapsible section headers (Account & Usage is a <details>, the other two are buttons). The extension saves each state per workspace and sends it back with 'restore'. */
const SECS={sm:{h:'smh',b:'smb'},act:{h:'acth',b:'actb'}};
function secSet(n,o,save){const s=SECS[n],h=$(s.h);h.setAttribute('aria-expanded',String(o));$(s.b).hidden=!o;if(n==='sm')$('sm').classList.toggle('shut',!o);
if(n==='act')vs.postMessage({type:'actOpen',open:o}); /* also stops/starts the chat-log polling, and is saved */
else if(save)vs.postMessage({type:'secOpen',name:n,open:o});}
$('smh').addEventListener('click',()=>secSet('sm',$('smh').getAttribute('aria-expanded')!=='true',true));
$('acth').addEventListener('click',()=>secSet('act',$('acth').getAttribute('aria-expanded')!=='true',true));
/* Vertical resize of the Activity section: dragging the splitter up grows it (Session Manager is the flexible section above and shrinks). Height is saved per workspace; double-click resets to content height. */
const SPL=$('spl'),ACTB=$('actb'),ACTW=$('act');
function actH(px,save){if(px==null){ACTW.classList.remove('sized');ACTW.style.removeProperty('--ah');}
else{px=Math.max(40,Math.min(Math.round(px),Math.max(80,window.innerHeight-120))); /* clamp so the splitter can never be dragged out of reach */
ACTW.style.setProperty('--ah',px+'px');ACTW.classList.add('sized');}
if(save)vs.postMessage({type:'secSize',name:'act',px:px==null?0:px});}
SPL.addEventListener('pointerdown',e=>{e.preventDefault();SPL.setPointerCapture(e.pointerId);
const y0=e.clientY,h0=ACTB.getBoundingClientRect().height;SPL.classList.add('drag');document.body.classList.add('dragging');
const mv=m=>actH(h0+(y0-m.clientY),false);
const up=()=>{SPL.removeEventListener('pointermove',mv);SPL.removeEventListener('pointerup',up);SPL.removeEventListener('pointercancel',up);
SPL.classList.remove('drag');document.body.classList.remove('dragging');
if(ACTW.classList.contains('sized'))actH(parseFloat(ACTW.style.getPropertyValue('--ah')),true); /* persist once, on release */};
SPL.addEventListener('pointermove',mv);SPL.addEventListener('pointerup',up);SPL.addEventListener('pointercancel',up);});
SPL.addEventListener('dblclick',()=>actH(null,true));
SPL.addEventListener('keydown',e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;e.preventDefault(); /* keyboard parity with the mouse */
actH(ACTB.getBoundingClientRect().height+(e.key==='ArrowUp'?16:-16),true);});
window.addEventListener('message',e=>{const d=e.data;if(!d||d.type!=='restore'||!d.secs)return;
if(typeof d.secs.actH==='number'&&d.secs.actH>0)actH(d.secs.actH,false);
if(typeof d.secs.acct==='boolean')$('acct').open=d.secs.acct;
if(typeof d.secs.sm==='boolean')secSet('sm',d.secs.sm,false);
if(typeof d.secs.act==='boolean')secSet('act',d.secs.act,false);});
$('qx').addEventListener('click',()=>{q.value='';q.dispatchEvent(new Event('input'));q.focus();});
q.addEventListener('input',qSync);window.addEventListener('message',qSync);qSync();
`;
