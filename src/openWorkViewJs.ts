/** View layer of the page script: filter box, state filters, sort, copy summary, empty states.
 *  Shares the page's top-level scope (CORE runs after it); nothing here touches the page at load.
 *  The copied summary stays English (summaryOf and its input values); only the page's own text is translated. */
export const OW_VIEW_JS = String.raw`
// [code, label] and [code, label, tooltip, needs pull request lookup]; the codes are saved and compared, the words are shown.
const SORTS=[['recent',L_STATUS.sortRecent],['name',L_STATUS.sortName]],DENS=[['relaxed',L_STATUS.densityRelaxed],['compact',L_STATUS.densityCompact]],FLAGS=[['pr',L_STATUS.flagPr,L_STATUS.flagPrTip,1],['fail',L_STATUS.flagFail,L_STATUS.flagFailTip,1],['dirty',L_STATUS.flagDirty,L_STATUS.flagDirtyTip,0],['push',L_STATUS.flagPush,L_STATUS.flagPushTip,0]];
const IC={open:'<path d="M6.5 3H3v10h10V9.5M9 3h4v4M13 3L7.5 8.5"/>',copy:'<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M3 10.5V3h7.5"/>',find:'<circle cx="7" cy="7" r="4"/><path d="M10 10l4 4"/>',pin:'<path d="M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z"/>',archive:'<rect x="2" y="3" width="12" height="3"/><path d="M3 6v7h10V6M6.5 9h3"/>',done:'<path d="M3 8.5l3.5 3.5L13 4.5"/>',undone:'<path d="M5 4L2.5 7 5 10M3 7h6.5a3.5 3.5 0 010 7H6"/>',retry:'<path d="M13 8a5 5 0 11-1.6-3.7M13 2.5v3h-3"/>',pr:'<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6M12 11V6.5A2.5 2.5 0 009.5 4H8"/>',link:'<path d="M6.5 9.5l3-3M7.5 4.5l1-1a2.6 2.6 0 013.7 3.7l-1 1M8.5 11.5l-1 1a2.6 2.6 0 01-3.7-3.7l1-1"/>',trash:'<path d="M3 4h10M6 4V2.5h4V4M4.5 4l.5 9.5h6l.5-9.5"/>',help:'<circle cx="8" cy="8" r="6"/><path d="M6.2 6.3a1.9 1.9 0 113 1.5c-.7.5-1.2.9-1.2 1.7M8 11.6v.1"/>',summary:'<rect x="3" y="2.5" width="10" height="11" rx="1"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',check:'<path d="M3 8.5l3.5 3.5L13 4.5"/>',ask:'<path d="M3 3h10v6.5H8l-3 3v-3H3z"/><path d="M5.8 6.2h4.4"/>',askcopy:'<path d="M3 3h10v6.5H8l-3 3v-3H3z"/><path d="M6 5.2l1.4 1.4L10 4.4"/>',branch:'<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-7 4"/>'};
function ico(n){return '<svg class="ic" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+(IC[n]||'')+'</svg>';}
function ibtn(a,label,icon,tip,extra){return '<button type="button" class="ab ib" data-a="'+a+'"'+(extra||'')+' aria-label="'+esc(label)+'" title="'+esc(tip||label)+'">'+ico(icon)+'</button>';}
function pctClass(p){return p>80?'cr':p>=50?'cy':'cg';}
const Q_DEBOUNCE_MS=200,BR_WATCH_MS=15000,SUM_WATCH_MS=5000,SUM_DONE_MS=2000;
let winCmd=false,fq='',flt={pr:false,fail:false,dirty:false,push:false},sortMode='recent',density='relaxed',sm={st:'',n:0},smT=0,smW=0,sec={},qT=0,ended=false,refocus='';
function filtering(){return fq!==''||flt.pr||flt.fail||flt.dirty||flt.push;}
function rowHay(r){const wt=r.kind==='wt',e=wt?null:fOf(r),f=wt?(r.w.facts&&r.w.facts.ok?r.w.facts:null):e&&e.f,rp=repos[wt?r.rk:f&&f.rk]||{};
const br=wt?(r.w.detached?'':r.w.branch||''):f?(f.detached?'':f.branch||''):'',p=prInfo(r),pr=p&&p.pr?'#'+p.pr.n+' pr '+p.pr.n+' '+(p.pr.title||''):'';
return [r.title,r.project,br,rp.name,f&&f.files?f.files.map(x=>x.p).join(' '):'',pr].join(' ');}
function filterOk(r){if(fq&&!filterMatch(rowHay(r),fq))return false;return flagPass(viewOf(r),flt);}
function filtered(v){return filtering()?v.filter(filterOk):v;}
function saveView(){vs.postMessage({type:'view',q:fq,f:{pr:flt.pr,fail:flt.fail,dirty:flt.dirty,push:flt.push},sort:sortMode,density:density,sec:sec});}
function applyQ(v){fq=String(v==null?'':v).trim().slice(0,80);saveView();render();}
function clearFilters(){fq='';$('fq').value='';flt={pr:false,fail:false,dirty:false,push:false};saveView();render();}
function toggleFlag(k){if(!(k in flt))return;flt[k]=!flt[k];refocus='[data-f="'+k+'"]';saveView();render();}
function setSort(v){if(!SORTS.some(s=>s[0]===v))return;sortMode=v;saveView();render();}
function setDensity(v){if(!DENS.some(s=>s[0]===v))return;density=v;densUi();saveView();render();}
function densUi(){document.documentElement.classList.toggle('dense',density==='compact');}
function sortLabel(){return SORTS.find(s=>s[0]===sortMode)[1];}
function applyView(v){v=v&&typeof v==='object'?v:{};fq=typeof v.q==='string'?v.q.slice(0,80):'';$('fq').value=fq;const f=v.f&&typeof v.f==='object'?v.f:{};flt={pr:f.pr===true,fail:f.fail===true,dirty:f.dirty===true,push:f.push===true};sortMode=SORTS.some(s=>s[0]===v.sort)?v.sort:'recent';density=v.density==='compact'?'compact':'relaxed';densUi();sec={};if(v.sec&&typeof v.sec==='object')Object.keys(v.sec).forEach(k=>{if(typeof v.sec[k]==='boolean')sec[k]=v.sec[k];});}
/** Open or closed: the saved choice, else open except Safe to remove, Everything else, and In progress when it lists more than 3 rows. */
function secOpen(k){return sec[k]!==undefined?sec[k]:k==='g:waiting'?waitN<=3:k!=='nb'&&k!=='g:tidy'&&k!=='g:idle';}
function toggleSec(k){if(!k||k.length>80)return;sec[k]=!secOpen(k);refocus='[data-a="sec"][data-s="'+k.replace(/[^A-Za-z0-9:_-]/g,'')+'"]';saveView();render();}
function viewUi(){const ae=document.activeElement;if(ae&&ae.dataset&&ae.dataset.f&&(ae.dataset.f in flt)&&!refocus)refocus='[data-f="'+ae.dataset.f+'"]';const flags=FLAGS.filter(f=>!f[3]||prsOn);
$('fch').innerHTML=flags.map(f=>'<button type="button" class="chip" data-a="flt" data-f="'+f[0]+'" aria-pressed="'+flt[f[0]]+'" data-tip="'+esc(f[2])+'">'+esc(f[1])+'</button>').join('')+(filtering()?'<button type="button" class="ab" data-a="clearf" aria-label="'+esc(L_STATUS.clearFiltersLabel)+'" data-tip="'+esc(L_STATUS.clearFiltersTip)+'">'+esc(L_STATUS.clearFilters)+'</button>':'');
const fn=FLAGS.filter(f=>flt[f[0]]).length;$('flc').textContent=String(fn);$('flc').hidden=!fn;const said=msgFill(density==='compact'?L_STATUS.viewCompact:L_STATUS.viewRelaxed,sortLabel());$('vwb').setAttribute('aria-label',fn?msgPlural(fn,L_STATUS.viewFiltersOne,L_STATUS.viewFiltersMany,said):said);
$('srm').querySelectorAll('input').forEach(i=>{i.checked=i.value===sortMode;});$('dnm').querySelectorAll('input').forEach(i=>{i.checked=i.value===density;});smUi();}
// The button has three states; the tooltip explains only the resting one.
function smUi(){const b=$('smb'),rest=sm.st!=='busy'&&sm.st!=='done',t=sm.st==='busy'?L_STATUS.copying:sm.st==='done'?msgPlural(sm.n,L_STATUS.copiedItemsOne,L_STATUS.copiedItemsMany):L_STATUS.copySummary;b.innerHTML=ico(sm.st==='done'?'check':'summary')+'<span>'+esc(t)+'</span>';b.title=rest?L_STATUS.copySummaryTip:t;b.setAttribute('aria-label',t);b.setAttribute('aria-busy',String(sm.st==='busy'));}
function summaryItems(){const now=Date.now();return visibleRows().map(r=>{const g=viewOf(r),dot=dotOf(r.id),b=bandOf(dot,g,r.last,now);if(b==='idle')return null;
const wt=r.kind==='wt',e=wt?null:fOf(r),f=wt?(r.w.facts&&r.w.facts.ok?r.w.facts:null):e&&e.f,br=wt?(r.w.detached?'':r.w.branch||''):f?(f.detached?'':f.branch||''):'';
return{band:b,title:r.title||(wt?'Worktree':'Untitled session'),project:r.project||'',branch:br,state:wt?'':({waiting:'waiting for you',unread:'unread',running:'running',background:'background agents'})[dot]||'',files:g?g.files||0:0,ahead:g?g.ahead||0:0,pr:g&&g.pr?g.pr:null,wt:wt,prOnly:!!(wt&&r.w.prOnly),ready:!!(g&&g.ready),locked:!!(g&&g.locked)};}).filter(Boolean);}
function copySummary(){if(sm.st==='busy')return;const s=summaryOf(summaryItems(),days);sm={st:'busy',n:s.n};smUi();clearTimeout(smW);smW=setTimeout(()=>{if(sm.st==='busy'){sm={st:'',n:0};smUi();say(L_STATUS.copyFailed);}},SUM_WATCH_MS);vs.postMessage({type:'summary',text:s.text,n:s.n});}
function onSummaryState(d){clearTimeout(smW);clearTimeout(smT);if(d.state==='done'){sm={st:'done',n:Number(d.n)||0};say(msgPlural(sm.n,L_STATUS.copiedSummaryOne,L_STATUS.copiedSummaryMany));smT=setTimeout(()=>{sm={st:'',n:0};smUi();},SUM_DONE_MS);}else{sm={st:'',n:0};say(L_STATUS.copyFailed);}smUi();}
function anyGit(){return Object.keys(gs).some(k=>gs[k].st==='ok');}
function gitSettled(){return Object.keys(gs).every(k=>gs[k].st==='ok'||gs[k].st==='none');}
function scanComplete(){if(!loaded||!ended||scanLive||notes.gitMissing||notes.more>0||!gitSettled())return false;
if(Object.keys(repos).some(k=>repos[k].st!=='ok'))return false;
if(rows.some(r=>r.fk&&!gs[r.fk]))return false;
if(prsOn&&Object.keys(repos).some(k=>{const q=prs[k];return !q||(q.st==='unavailable'?q.reason!=='not a GitHub repository':q.st!=='ok');}))return false;return true;}
function allClear(vis){if(filtering()||!vis.length||!anyGit()||!scanComplete())return false;const by=bandRows(vis,dots,bandHeld);return!by.needs.length&&!by.finish.length&&!by.waiting.length&&!by.tidy.length;}
function clearHtml(){return '<div class="clear" role="status"><h2>'+esc(L_STATUS.allClear)+'</h2><p>'+esc(msgPlural(days,L_STATUS.allClearTextOne,L_STATUS.allClearTextMany))+'</p></div>';}
function viewKey(e){const t=e.target||{},typing=t.id==='fq'||/^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName||''));if(e.ctrlKey||e.metaKey||e.altKey)return false;
if(typing){if(t.id==='fq'&&e.key==='Escape'){e.preventDefault();if($('fq').value){$('fq').value='';clearTimeout(qT);applyQ('');}else $('fq').blur();return true;}
if(t.id==='fq'&&e.key==='ArrowDown'){const b=document.querySelector('.rb');if(b){e.preventDefault();b.focus();}return true;}return true;}
if(e.key==='/'){e.preventDefault();$('fq').focus();if($('fq').select)$('fq').select();return true;}
if(e.key==='?'){e.preventDefault();pop.toggle('mob','shm');return true;}return false;}
`;
