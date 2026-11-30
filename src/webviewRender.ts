/** Webview script part: row, group and section rendering. Shares top-level scope with webviewJs. */
import { BUSY_DOT_STATES } from './liveState';
import { SEARCH_STATUS } from './searchStatus';

export const RENDER = String.raw`
const CHEV='<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TAG_SVG='<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2.500 2.500h5l6 6-5 5-6-6z"/><circle cx="5.500" cy="5.500" r="1"/></svg>';
const SRCH=${JSON.stringify(SEARCH_STATUS)}; /* injected from the host (searchStatus.ts): the codes a search without results arrives with */
/* a failure, as opposed to a search that ran and matched nothing */
function isFail(m){return m===SRCH.failed||m===SRCH.timedOut;}
/* the translated sentence of a status code, shown and announced alike; '' for anything that is not a code (progress text, empty) */
function nmText(m){return m===SRCH.noMatches?L_SIDEBAR.noMatches:m===SRCH.failed?L_SIDEBAR.searchFailed:m===SRCH.timedOut?msgKnown(m):'';}
function dotHtml(id){const d=dots[id]||{s:'idle'},t=dotText(d);
return '<span '+dotAttrs(d)+' role="img" aria-label="'+esc(t)+'" data-tip="'+esc(dotTip(d))+'"></span>';}
function decorated(r){const d=dots[r.id];return pins.has(r.id)||!!d;}
function stamp(r){return r.hits>0&&r.snipAt?r.snipAt:r.last;}
/* true while the live dots say the chat is working (running, or background tasks still going, which dotState puts in 'also' when another state wins). The dots map is the only live signal the host already posts and it carries no timestamp, so busy is a boolean override rather than a newer time. */
const CC_BUSY=${JSON.stringify(BUSY_DOT_STATES)}; /* injected from the host (liveState.ts BUSY_DOT_STATES): the working dot states are named once, so a host rename cannot silently strip markers from busy chats */
function ccBusy(id){const d=dots[id];if(!d)return false;return [d.s].concat(Array.isArray(d.also)?d.also:[]).some(k=>CC_BUSY.indexOf(k)>=0);}
/* true when the chat's last activity is older than the dormancy threshold (ccMs, 0 = never). Uses r.last (newest transcript message time), not stamp(): stamp() is the search-hit time while a search is active, which is not activity. r.last can be stale (search/pinned rows are not refetched; a long tool call writes no message), so a busy chat is never dormant. */
/* newest last per chat id across every row list the page holds. Pinned rows (meta message) and search rows (lastRs) are snapshots that sessions refreshes never touch, so the same chat can carry an older last there than in the freshly fetched session rows; the newest value wins so a stale snapshot cannot hide an active chat. Rebuilt only when a list is replaced (compared by reference), not per row. */
let ccLastKey=null,ccLastIdx={};
function ccLast(r){const lists=[lastRs,pinned,sess?sess.rows:null,sess?sess.arch:null];
if(!ccLastKey||lists.some((l,i)=>l!==ccLastKey[i])){ccLastKey=lists;ccLastIdx={};lists.forEach(l=>(l||[]).forEach(x=>{if(!(ccLastIdx[x.id]>=x.last))ccLastIdx[x.id]=x.last;}));}
return Math.max(r.last,ccLastIdx[r.id]||0);}
function ccDormant(r){return ccMs>0&&Date.now()-ccLast(r)>ccMs&&!ccBusy(r.id);}
/* ids of colored rows that are currently dormant, as one comparable string; the tick re-renders only when this changes */
let ccSig='';
function ccSigNow(){const seen={};lastRs.concat(pinned,sess?sess.rows.concat(sess.arch||[]):[]).forEach(r=>{if(ccol[r.id]!==undefined&&ccDormant(r))seen[r.id]=1;});return Object.keys(seen).sort().join(',');}
/* tick every 10s: re-render only when the dormant set changed; the early return skips all work when the feature is off and nothing is left hidden (ccSig empty), so a disabled setting costs nothing */
function ccTick(){if(ccMs<=0&&!ccSig)return;const s=ccMs>0?ccSigNow():'';if(s!==ccSig){ccSig=s;rerender();}}
function resOf(id){return lastRs.concat(pinned,sess?sess.rows.concat(sess.arch||[]):[]).find(r=>r.id===id);}
function reEsc(t){return t.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function full(ms){return new Date(ms).toLocaleString();}
let noteIn='';
function takeNote(){const n=noteIn;noteIn='';return n?'<span class="sm">'+n+'</span>':'';}
function chatsN(n){return msgPlural(n,L_SIDEBAR.sessionsOne,L_SIDEBAR.sessionsMany);}
/* display name of a day group; the key (dayBucket) stays English because collapse state and DAY_ORDER use it */
function dayName(k){return {'All Sessions':L_SIDEBAR.dayToday,'Yesterday':L_SIDEBAR.dayYesterday,'This Week':L_SIDEBAR.dayWeek,'Older':L_SIDEBAR.dayOlder}[k]||k;}
function sec(key,label,n,body,cls,note){const o=!col.has(key);
return '<div class="'+cls+(o?' open':'')+'" data-sec="'+esc(key)+'" role="button" tabindex="0" aria-expanded="'+o+'" data-tip="'+esc(msgFill(o?L_SIDEBAR.secCollapse:L_SIDEBAR.secExpand,label))+'">'+CHEV+'<span class="sn">'+esc(label)+'</span>'+(note||'')+(key==='sec:res'?'':'<span class="pill" role="img" aria-label="'+esc(chatsN(n))+'" data-tip="'+esc(chatsN(n))+'">'+n+'</span>')+'</div>'+(o?body:'');}
function ordered(rs,srt){const a=rs.slice(),k=srt||sort.value;
if(k==='time')a.sort((x,y)=>stamp(y)-stamp(x));
else if(k==='title')a.sort((x,y)=>x.title.toLowerCase().localeCompare(y.title.toLowerCase()));
else if(k==='length')a.sort((x,y)=>(y.msgs||0)-(x.msgs||0));
else if(k==='cost')a.sort((x,y)=>(y.cost||0)-(x.cost||0));
else if(k==='context')a.sort((x,y)=>ctxKey(y)-ctxKey(x));
else a.sort((x,y)=>y.score-x.score);
return a.filter(r=>pins.has(r.id)).concat(a.filter(r=>!pins.has(r.id)));}
function marked(s,rg){let o='',p=0;for(const g of rg){o+=esc(s.slice(p,g[0]))+'<mark>'+esc(s.slice(g[0],g[1]))+'</mark>';p=g[1];}
return o+esc(s.slice(p));}
function snip(r){return marked(r.snippet,r.ranges);}
function tagActive(t){return new RegExp('(^|\\s)tag:'+reEsc(t)+'(\\s|$)','i').test(q.value);}
function chips(id){return (tags[id]||[]).map(t=>'<span class="chip'+(tagActive(t)?' on':'')+'" data-a="tag" data-t="'+esc(t)+'" data-tip="'+esc(L_SIDEBAR.filterByTag)+'" aria-label="'+esc(msgFill(L_SIDEBAR.filterByTagName,t))+'" role="button" tabindex="0"><span class="ct">'+esc(t)+'</span><b class="cx" data-a="untag" data-t="'+esc(t)+'" data-tip="'+esc(L_SIDEBAR.removeTag)+'" aria-label="'+esc(msgFill(L_SIDEBAR.removeTagName,t))+'" role="button" tabindex="0">×</b></span>').join('');}
function fileChip(f){const b=f.path.split(/[\\/]/).pop()||f.path;return '<span class="fp'+(f.edited?' ed':'')+'" data-tip="'+esc(msgFill(f.edited?L_SIDEBAR.edited:L_SIDEBAR.read,f.path))+'">'+(f.edited?'✎ ':'')+esc(b)+'</span>';}
/* wraps each emoji of title html (outside tags, so search marks stay intact) in a span the archived style can grey out */
const EMOJI_RE=/\p{Extended_Pictographic}(?:\uFE0F|\u20E3|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*/gu;
function emojiWrap(h){return h.split(/(<[^>]*>)/).map(x=>x.charAt(0)==='<'?x:x.replace(EMOJI_RE,m=>'<span class="em">'+m+'</span>')).join('');}
function hdHtml(r,op){const p=pins.has(r.id),ia=arch.has(r.id),tg=tagIn&&tagIn.id===r.id;
const ti0=r.titleShown&&(!op||r.titleShown===r.title)?marked(r.titleShown,r.titleRanges):esc(r.title),ti=ia?emojiWrap(ti0):ti0;
/* the three toggle buttons name their action in the tooltip and the accessible name alike */
const al=esc(ia?L_SIDEBAR.unarchive:L_SIDEBAR.archive),pl=esc(p?L_SIDEBAR.unpin:L_SIDEBAR.pin),dl=esc(op?L_SIDEBAR.hideDetails:L_SIDEBAR.details);
/* the status dot no longer sits at the left: it lives inside the context ring slot at the far right of .rc (see slotHtml) */
/* tch: the header carries a file icon, so the hover actions must leave room for it (TOUCH_CSS) */
return '<div class="hd'+(r.touch?' tch':'')+'"><span class="t" data-tip="k:title">'+ti+'</span>'+rcHtml(r,op,Date.now())+'<span class="ia">'
+'<button class="ic tg'+(tg?' on':'')+'" data-a="addtag" data-tip="'+esc(L_SIDEBAR.addTag)+'" aria-label="'+esc(L_SIDEBAR.addTag)+'">'+TAG_SVG+'</button>'
+'<button class="ic ar'+(ia?' on':'')+'" data-a="arch" data-tip="'+al+'" aria-label="'+al+'">'+(ia?UNARCH_SVG:ARCH_SVG)+'</button>'
+'<button class="ic pn'+(p?' on':'')+'" data-a="pin" data-tip="'+pl+'" aria-label="'+pl+'" aria-pressed="'+p+'">'+(p?'★':'☆')+'</button></span>'
+'<button class="ic'+(op?' on':'')+'" data-a="exp" data-tip="'+dl+'" aria-label="'+dl+'" aria-expanded="'+op+'">'+CHEV+'</button></div>';}
function rowHtml(r){
const now=Date.now(),op=open.has(r.id),ia=arch.has(r.id),cc=/^\d{1,2}$/.test(String(ccol[r.id]))&&!ccDormant(r)?ccol[r.id]:''; /* a dormant chat keeps its saved color (ccol is untouched) but shows no marker, so reactivation brings the same color back */
return '<div class="r'+(op?' open':'')+(ia?' arc':'')+(r.id===curId?' cur':'')+(cc!==''?' cc cc'+cc:'')+'" data-id="'+esc(r.id)+'" data-vscode-context="'+esc(JSON.stringify({webviewSection:'chat',id:r.id,ccsArchived:ia,ccsPinned:pins.has(r.id),ccsUnread:(dots[r.id]||{}).s==='unread'}))+'" tabindex="0"><div class="rh">'
+hdHtml(r,op)+metaHtml(r,now)+'<span class="chips">'+(op?'':(decorated(r)?chips(r.id):'')+tagInput(r.id))+'</span>'+sxHtml(r)+'</div>'+(op?exHtml(r):'')+'</div>';}
function groupsHtml(a){const now=Date.now(),g={};
a.forEach(r=>{const k=dayBucket(stamp(r),now);(g[k]=g[k]||[]).push(r);});
const ks=DAY_ORDER.filter(k=>g[k]);
if(ks.length===1&&!pinShown())return a.map(rowHtml).join('');
return ks.map((k,i)=>sec('grp:'+k,dayName(k),g[k].length,g[k].map(rowHtml).join(''),'gh')).join('');}
function resultsHtml(rs){const a=ordered(rs);if(!a.length)return '';
if(sort.value==='time')return groupsHtml(a);
if(!pinShown())return a.map(rowHtml).join('');
return sec('sec:res',L_SIDEBAR.results,a.length,a.map(rowHtml).join(''),'sl',takeNote());}
function openFirst(a){const t=[],r=[],on=!lastQ&&!nmText(lastMsg); /* open sessions first: All sessions list only, never while searching */
a.forEach(x=>{if(on&&dots[x.id])t.push(x);else r.push(x);});return{top:t,rest:r};}
function sessBody(a){return sort.value==='time'?groupsHtml(a):a.map(rowHtml).join('');}
function sessRows(a){const g=openFirst(a);if(!g.top.length||!g.rest.length)return sessBody(a);
return g.top.map(rowHtml).join('')+'<div class="osep" role="separator"></div>'+sessBody(g.rest);}
function sessHtml(keep){if(!sessOn)return '';
/* no matches and failures share one notice; it does not wait for the session rows, which never arrive when the worker is gone */
const said=nmText(lastMsg),nm=said?'<div class="nm">'+esc(said)+'</div>':'';
if(!sess||!keep.length)return nm;
/* the session list stays under the notice by design (a way to open a session without clearing the search); the caption says so, and is added only when rows follow */
const cap=nm?'<div class="nmh">'+esc(L_SIDEBAR.noMatchesList)+'</div>':'';
const a=ordered(keep,sort.value==='score'?'time':sort.value),body=sessRows(a);
if(sort.value==='time'||!pinShown())return nm+cap+body;
return nm+cap+sec('sec:all',L_SIDEBAR.allSessions,a.length,body,'sl',takeNote());}
function pinnedLive(){return pinned.filter(r=>!arch.has(r.id));}
function pinShown(){return sessOn&&!lastQ&&!busy&&pinnedLive().length>0;}
function sessBase(){return hasResults||!sessOn||!sess?[]:(pinShown()?sess.rows.filter(r=>!pins.has(r.id)):sess.rows);}
function renderPinned(){
/* Bug fixed: pinEl was rebuilt with innerHTML on every render, destroying the focused slot (and its restored focus after the context popover closed). patch() diffs by key and keeps unchanged nodes and focus, as for the main list; an empty string removes the section. */
if(!pinShown()){patch(pinEl,'');return;}
const pl=pinnedLive();patch(pinEl,sec('sec:pin',L_SIDEBAR.pinned,pl.length,pl.map(rowHtml).join(''),'sl'));}
function progTxt(d,t){return d<t?msgFill(L_SIDEBAR.searchedOf,d,t):'';}
function noteText(){return '';}
function nkey(x,seen){const b=x.dataset.sec?'s:'+x.dataset.sec:'r:'+(x.dataset.id||x.className);seen[b]=(seen[b]||0)+1;return b+'#'+seen[b];}
function topOf(el,x){while(x&&x.parentNode!==el)x=x.parentNode;return x;}
function refocus(f,fd){let t=f;if(fd){t=Array.from(f.querySelectorAll(fd.tag)).find(x=>x.dataset.a===fd.a&&x.dataset.t===fd.t&&x.className===fd.c)||f;}if(t.focus)t.focus();}
function patch(el,html){const t=document.createElement('template');t.innerHTML=html;const nw=Array.from(t.content.children);
const act=document.activeElement,top=act&&act!==el&&el.contains(act)?topOf(el,act):null,ak=top?nkey(top,{}):null,fd=top&&act!==top?{tag:act.tagName,a:act.dataset.a,t:act.dataset.t,c:act.className}:null;
const old=new Map(),s1={};Array.from(el.children).forEach(c=>old.set(nkey(c,s1),c));
const s2={};let prev=null;
for(const n of nw){const k=nkey(n,s2),o=old.get(k);let node=n;
if(o){old.delete(k);if(o.outerHTML===n.outerHTML)node=o;else el.replaceChild(n,o);}
const ref=prev?prev.nextSibling:el.firstChild;if(node!==ref)el.insertBefore(node,ref);prev=node;}
old.forEach(o=>o.remove());
if(ak&&!act.isConnected){const s3={},f=Array.from(el.children).find(c=>nkey(c,s3)===ak);if(f)refocus(f,fd);}}
/* Screen readers: #list is rebuilt by patch() and is not a live region, so the notice (no matches or a failed search) is spoken through #nmlive, which stays in the page. #status is not reused: every render rewrites it, and it also carries the status filter note.
Written only when the notice appears, changes or goes away, because writing the same text again would repeat it. A search that is still typed (stale) or running (busy) has no outcome yet, so the previous state is held and further typing with the same outcome stays silent. */
let nmSaid=''; /* the status code last announced */
function nmAnnounce(){if(busy||stale)return;const code=!hasResults&&sessOn&&nmText(lastMsg)?lastMsg:'';
if(code===nmSaid)return;nmSaid=code;$('nmlive').textContent=nmText(code);}
/* Enter asks for the same search again: a repeated failure is news to the person who retried, so the old one is forgotten (and the region emptied, or the same text would not be spoken). No matches stays silent: nothing went wrong. */
function nmRetry(){if(!isFail(nmSaid))return;nmSaid='';$('nmlive').textContent='';}
function render(rs,msg){lastRs=rs;lastMsg=msg;hasResults=rs.length>0;
/* every render recomputes the dormant signature so the next tick re-renders only on a real change, not because a normal render left ccSig stale */
ccSig=ccMs>0?ccSigNow():'';
const base=hasResults?rs.filter(r=>!arch.has(r.id)):sessBase(),keep=stKeep(base);
const capOn=capShown(),t=capOn?'':noteText(),hid=base.length-keep.length;
noteIn=t||hid?esc(t)+stNote(hid,!!t):'';
fbSync(base);
patch(list,hasResults?resultsHtml(keep):sessHtml(keep));
const used=noteIn==='';st.classList.toggle('vh',used);st.textContent=t+(hid?(t?' · ':'')+msgFill(L_SIDEBAR.hiddenByFilter,hid):'');
if(!used){st.innerHTML=noteIn;noteIn='';}
nmAnnounce();
$('cap').innerHTML=capHtml();renderPinned();renderArch();sumSync();tipSync();ctxSync();} /* ctxSync: the context popover follows its re-rendered slot (or closes when the row is gone) */
`;