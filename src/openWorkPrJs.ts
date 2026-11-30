/** Pull request layer of the Open Work page script: per-repository PR state and per-PR check results from streamed host messages.
 *  Shares the page's top-level scope (GIT_JS and CORE run with it); nothing here touches the page at load.
 *  Review words and failure reasons stay English codes (compared as such) and are translated where they are shown. */
export const OW_PR_JS = String.raw`
const WATCH_PR_MS=25000,SPINP='<span class="spin" role="img" aria-label="'+esc(L_STATUS.checkingPrLabel)+'"></span>',PERM={'gh not installed':1,'not a GitHub repository':1,'not signed in to gh':1},CHK=['passing','failing','pending','none','unavailable'],PRS_OFF=L_STATUS.prsOffTip;
let prs={},prsOn=true,pwatch={},ghs=null;
function revWord(v){const m={APPROVED:'approved',CHANGES_REQUESTED:'changes requested',REVIEW_REQUIRED:'review requested'};return m[v]||(/^(approved|changes requested|review requested)$/.test(v)?v:'');}
/** The words shown for a review code. */
function revText(v){const m={'approved':L_STATUS.reviewApproved,'changes requested':L_STATUS.reviewChanges,'review requested':L_STATUS.reviewRequested};return m[v]||v;}
/** A check name from GitHub, except the stand-in the host uses for a check with no name. */
function checkName(n){return n==='unnamed check'?L_REASON.unnamedCheck:n;}
function prSite(r){let rk='',b='';if(r.kind==='wt'){rk=r.rk||'';b=r.w&&!r.w.detached?r.w.branch||'':'';}else{const e=fOf(r),f=e&&e.f;if(f){rk=f.rk||'';b=f.detached?'':f.branch||'';}}return rk&&b?{rk:rk,b:b}:null;}
function prInfo(r){if(!prsOn)return null;const s=prSite(r);if(!s)return null;const p=prs[s.rk];if(!p)return{rk:s.rk,p:null,pr:null,c:null};
const pr=p.by&&p.by[s.b]?p.by[s.b]:null;return{rk:s.rk,p:p,pr:pr,c:pr?p.chk[pr.n]||null:null};}
function prFact(r){const q=prInfo(r);if(!q||!q.pr)return undefined;const c=q.c;return{n:q.pr.n,review:q.pr.review||'',draft:!!q.pr.draft,checks:c&&c.st!=='checking'?c.st:'unknown'};}
function prTimeout(rk){const p=prs[rk];if(!p)return;if(p.st==='queued'||p.st==='checking'){p.st='unavailable';p.reason='timed out';}
Object.keys(p.chk).forEach(n=>{const c=p.chk[n];if(c.st==='checking'){c.st='unavailable';c.reason='timed out';}c.re=false;});}
function prSilence(){Object.keys(prs).forEach(prTimeout);}
function pwatchKey(rk){clearTimeout(pwatch[rk]);pwatch[rk]=setTimeout(()=>{delete pwatch[rk];prTimeout(rk);sched();},WATCH_PR_MS);}
function prDone(rk){clearTimeout(pwatch[rk]);delete pwatch[rk];}
function onPrs(d){if(d.scan!==scan||typeof d.repo!=='string'||!prsOn)return;touch();const p=prs[d.repo]||(prs[d.repo]={chk:{},by:{},st:'',reason:''});
p.st=String(d.state||'');p.reason=d.reason?String(d.reason):'';if(d.state==='ok')p.at=Date.now();
if(d.state==='ok'&&d.by&&typeof d.by==='object'){p.by={};Object.keys(d.by).forEach(b=>{const x=d.by[b];if(x&&x.n>0)p.by[b]={n:Number(x.n),title:String(x.title||''),draft:!!x.draft,review:revWord(String(x.review||'')),link:!!x.link};});
p.all=Array.isArray(d.all)?d.all.slice(0,100).filter(x=>x&&x.n>0&&typeof x.b==='string').map(x=>({b:x.b,n:Number(x.n),title:String(x.title||''),draft:!!x.draft,review:revWord(String(x.review||'')),link:!!x.link})):[];}
prDone(d.repo);if(d.state==='checking'||d.state==='ok')pwatchKey(d.repo);sched();}
function onChecks(d){if(d.scan!==scan||typeof d.repo!=='string'||!prsOn||!(d.n>0))return;touch();const p=prs[d.repo]||(prs[d.repo]={chk:{},by:{},st:'',reason:''}),n=Number(d.n),o=p.chk[n];
if(d.state==='checking'){if(o&&o.st!=='checking'&&o.st!=='unavailable')o.re=true;else p.chk[n]={st:'checking'};}
else p.chk[n]={st:CHK.indexOf(d.state)>=0?d.state:'unavailable',total:Number(d.total)||0,failing:Number(d.failing)||0,pending:Number(d.pending)||0,names:Array.isArray(d.names)?d.names.slice(0,5).map(String):[],reason:d.reason?String(d.reason):''};
pwatchKey(d.repo);sched();}
function setPrsOn(v){const on=v!==false;if(on===prsOn&&prsSet)return;prsSet=true;prsOn=on;if(!on){prs={};ghs=null;Object.keys(pwatch).forEach(k=>clearTimeout(pwatch[k]));pwatch={};}prsUi();sched();}
let prsSet=false;
function onGh(d){if(d.scan!==scan||!prsOn)return;ghs={st:/^(ok|missing|unauth|error)$/.test(String(d.state))?String(d.state):'error',reason:d.reason?String(d.reason):''};ghUi();sched();}
function ghUi(){const b=$('ghs');if(!b)return;const s=ghStatus({on:prsOn,gh:ghs,repos:Object.keys(prs).map(k=>({st:prs[k].st,reason:prs[k].reason,at:prs[k].at||0})),now:Date.now()});
b.className='gst g-'+s.cls;b.dataset.g=s.kind;b.dataset.tip=s.tip;$('ght').textContent=s.text;b.setAttribute('aria-label',msgFill(L_STATUS.ghLabel,s.text,s.tip));}
function ghClick(){const b=$('ghs');if(b&&b.dataset.g==='off')vs.postMessage({type:'prsSetting'});else refresh();}
// Failure reason code to the short words of the cell.
const UNK={'not a GitHub repository':L_STATUS.unkNotGithub,'gh not installed':L_STATUS.unkGhMissing,'not signed in to gh':L_STATUS.unkSignedOut,'timed out':L_STATUS.unkTimedOut,'GitHub not reachable':L_STATUS.unkOffline,'GitHub rate limit reached':L_STATUS.unkRateLimited,'canceled':L_STATUS.unkCanceled};
function prUnk(why){return '<span class="q unk" data-tip="'+esc(msgFill(L_STATUS.prUnknownTip,why?msgKnown(why):L_STATUS.lookupFailed))+'">'+esc(UNK[why]||L_STATUS.lookupFailed)+'</span>';}
function brSite(r){const s=prSite(r);if(!s)return null;const p=prsOn?prs[s.rk]:null;return p&&p.st==='unavailable'&&p.reason==='not a GitHub repository'?null:s;}
function brCell(r,c){if(!c.br)return'<span class="nb">\u2014</span>';const s=brSite(r);if(!s)return c.br;const q=prInfo(r),n=q&&q.pr&&q.pr.link?q.pr.n:0;
return '<span class="lk" role="link" data-a="brl" data-k="'+esc(s.rk)+'" data-b="'+esc(s.b)+'" data-n="'+n+'" data-tip="'+esc(n?msgFill(L_STATUS.openPrOnGithub,n):L_STATUS.openBranchOnGithub)+'">'+c.br+'</span>';}
function brAct(r,t){const s=brSite(r);if(!s)return'';const q=prInfo(r),n=q&&q.pr&&q.pr.link?q.pr.n:0;
return ibtn('brl',n?msgFill(L_STATUS.openPrOnGithubLabel,n,t):msgFill(L_STATUS.openBranchOnGithubLabel,t),'branch',n?L_STATUS.openPrTip:L_STATUS.openBranchOnGithub,' data-k="'+esc(s.rk)+'" data-b="'+esc(s.b)+'" data-n="'+n+'"');}
function prsUi(){const t=$('ttl');if(!t)return;ghUi();$('wrap').classList.toggle('wpr',prsOn);if(prsOn){t.removeAttribute('data-tip');delete t.dataset.tip;}else{t.setAttribute('data-tip',PRS_OFF);t.dataset.tip=PRS_OFF;}}
function prB(x,t){return '<span class="prb '+(x.merged?'pm':x.draft?'pd':'po')+'">'+esc(t)+'</span>';}
function prRetryKey(q){return q&&q.p&&q.p.st==='unavailable'&&!PERM[q.p.reason]?'p'+q.rk.slice(1):'';}
// The leading symbol stays outside the translated words: exPr cuts it off again.
function ckText(c){if(c.st==='failing')return'✗ '+msgFill(L_STATUS.checksFailing,c.failing,c.total);if(c.st==='pending')return'◔ '+L_STATUS.checksPending;if(c.st==='passing')return'✓ '+L_STATUS.checksPassing;return'';}
function ckTip(c){return c.st==='failing'&&c.names&&c.names.length?msgFill(L_STATUS.failingNames,c.names.map(x=>checkName(x)).join(', ')):c.st==='pending'?msgPlural(c.total,L_STATUS.checksRunningOne,L_STATUS.checksRunningMany,c.pending):c.st==='passing'?msgPlural(c.total,L_STATUS.checksPassedOne,L_STATUS.checksPassedMany):'';}
function prCells(r){const none={pr:'',ck:'',busy:false,retry:''};if(!prsOn)return none;const q=prInfo(r);if(!q||!q.p)return none;const p=q.p;
if(p.st==='queued')return{pr:'<span class="q" data-tip="'+esc(L_STATUS.waitingPrTip)+'">…</span>',ck:'',busy:true,retry:''};
if(p.st==='checking')return{pr:SPINP+' '+esc(L_STATUS.checkingWord),ck:'',busy:true,retry:''};
if(p.st==='unavailable'){const rt=prRetryKey(q);return{pr:prUnk(p.reason),ck:'',busy:false,retry:rt};}
if(!q.pr)return{pr:p.st==='ok'?'<span class="q" data-tip="'+esc(L_STATUS.noPrTip)+'">'+esc(L_STATUS.noPr)+'</span>':'',ck:'',busy:false,retry:''};
const x=q.pr,c=q.c,head=x.draft?msgFill(L_STATUS.prDraft,'#'+x.n):'#'+x.n,pr=x.review?head+' '+revText(x.review):head;
if(!c||c.st==='checking')return{pr:prB(x,pr),ck:SPINP+' '+esc(L_STATUS.checkingWord),busy:true,retry:''};
if(c.st==='unavailable'){const rt=PERM[c.reason]?'':'p'+q.rk.slice(1);return{pr:prB(x,pr),ck:'<span class="q" data-tip="'+esc(c.reason?msgKnown(c.reason):'')+'">'+esc(L_STATUS.prInfoUnavailable)+'</span>',busy:false,retry:rt};}
const cls=c.st==='failing'?'fail':c.st==='pending'?'pend':c.st==='passing'?'pass':'';
return{pr:prB(x,pr),ck:c.st==='none'?'':'<span class="ck '+cls+'" data-tip="'+esc(ckTip(c))+'">'+esc(ckText(c))+'</span>'+(c.re?' '+SPINP:''),busy:!!c.re,retry:''};}
function exPr(r){const q=prInfo(r);if(!q||!q.pr)return[];const x=q.pr,c=q.c;let title='#'+x.n+' '+(x.title||'');if(x.draft)title=msgFill(L_STATUS.prTitleDraft,title);if(x.review)title+=' ('+revText(x.review)+')';
const kv=[[L_STATUS.kvPullRequest,esc(title)]];
if(c&&(c.st==='failing'||c.st==='pending'||c.st==='passing'))kv.push([L_STATUS.kvChecks,esc(ckText(c).slice(2)+(c.st==='failing'&&c.names&&c.names.length?': '+c.names.map(x=>checkName(x)).join(', '):''))]);
else if(c&&c.st==='unavailable')kv.push([L_STATUS.kvChecks,esc(msgFill(L_STATUS.prInfoUnavailableWhy,c.reason?msgKnown(c.reason):L_STATUS.unknownWord))]);return kv;}
function prActs(r,t){const q=prInfo(r);if(!q||!q.pr||!q.pr.link)return'';const n=q.pr.n,k=esc(q.rk);
return ibtn('pr',msgFill(L_STATUS.openPrLabel,n,t),'pr',msgFill(L_STATUS.openPrNumber,n),' data-k="'+k+'" data-n="'+n+'"')
+ibtn('prc',msgFill(L_STATUS.copyPrLinkLabel,t),'link',L_STATUS.copyPrLinkTip,' data-k="'+k+'" data-n="'+n+'"');}
function prNote(){let n=0,why='';Object.keys(prs).forEach(k=>{const p=prs[k];if(p.st==='unavailable'){n++;if(!why)why=p.reason||'';}});
if(!prsOn||!n)return'';return why?msgPlural(n,L_STATUS.prsUnavailableWhyOne,L_STATUS.prsUnavailableWhyMany,msgKnown(why)):msgPlural(n,L_STATUS.prsUnavailableOne,L_STATUS.prsUnavailableMany);}
`;
