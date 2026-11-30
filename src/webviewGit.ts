/** Webview script part: status chip, git icon, Git section and query shortcuts. Shares top-level scope with webviewJs. */
export const GIT_CSS = String.raw`
.gi{display:inline-flex;align-items:center;gap:2px;flex:none;padding:0 3px;border:none;border-radius:3px;background:transparent;color:var(--vscode-descriptionForeground);cursor:pointer;line-height:16px;opacity:.75}
.gi:hover,.gi:focus-visible{opacity:1;color:var(--vscode-foreground);background:var(--vscode-toolbar-hoverBackground)}
.gi svg{width:12px;height:12px}
.gps{display:flex;flex-wrap:wrap;gap:4px}
.gp{display:inline-flex;align-items:center;gap:4px;max-width:100%;min-width:0;padding:0 7px;border-radius:9px;line-height:18px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.gp.cm{font-family:var(--vscode-editor-font-family);border-radius:3px;background:transparent;color:var(--vscode-descriptionForeground);border:1px solid var(--vscode-widget-border,transparent)}
.gp .br{opacity:.75}
.gr{display:flex;gap:8px;align-items:baseline;margin:2px 0;}
.gk{flex:none;width:84px;color:var(--vscode-descriptionForeground)}
.gv{min-width:0;overflow-wrap:anywhere}
.gm,.up,.dn,.gn{}
.up,.dn{font-weight:600}
.gn{color:var(--vscode-editorWarning-foreground)}
.gfs{display:flex;flex-wrap:wrap;gap:4px;margin:2px 0 4px 92px}
.gf{display:inline-flex;gap:4px;padding:0 6px;border-radius:3px;line-height:18px;cursor:pointer;border:1px solid var(--vscode-widget-border,transparent);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gf:hover,.gf:focus-visible{outline:1px solid var(--vscode-focusBorder)}
.gp2{font-family:var(--vscode-editor-font-family);}
.gw{margin:1px 0}
.gw.here{font-weight:600}
.gp.pr{white-space:normal}
.gmore{align-self:center;color:var(--vscode-descriptionForeground)}
.gw.gone{opacity:.75}
.wk{margin:2px 0 4px}
.wk .gp{margin-left:4px}
.gp:hover,.gp:focus-visible{outline:1px solid var(--vscode-focusBorder)}
.ex .xh .pill{min-width:16px;padding:0 4px;font-size:calc(var(--vscode-font-size) - 2px);line-height:1.3}
.ex .xh .pill.z{opacity:.45;background:transparent;color:var(--vscode-descriptionForeground)}
.ex .xh .pill.w{background:transparent;color:var(--vscode-descriptionForeground);opacity:.6}
`;

export const GIT_JS = String.raw`
const GIT_SVG='<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="6" r="1.6"/><path d="M4 5.1v5.8M12 7.6c0 2.4-3.4 2.4-8 4"/></svg>';
function commitsN(n){return msgPlural(n,L_SIDEBAR.commitsOne,L_SIDEBAR.commitsMany);}
function filesN(n){return msgPlural(n,L_SIDEBAR.filesOne,L_SIDEBAR.filesMany);}
function gitIcon(r){const n=(r.prs||0)+(r.commits||0);if(!n)return '';
const t=(r.prs?msgPlural(r.prs,L_SIDEBAR.prsOne,L_SIDEBAR.prsMany):'')+(r.prs&&r.commits?', ':'')+(r.commits?commitsN(r.commits):'');
return '<button class="gi" data-a="git" data-tip="'+esc(msgFill(L_SIDEBAR.showGit,t))+'" aria-label="'+esc(msgFill(L_SIDEBAR.gitActivity,t))+'">'+GIT_SVG+'<span>'+n+'</span></button>';}
function gitPill(cls,a,k,v,label,tip,br){return '<span class="gp'+cls+'" data-a="'+a+'" data-'+k+'="'+esc(v)+'" role="button" tabindex="0" aria-label="'+esc(tip)+'" data-tip="'+esc(tip)+'">'+esc(label)+(br?' <span class="br">'+esc(msgFill(L_SIDEBAR.onBranch,br))+'</span>':'')+'</span>';}
const LAZY=/^(git|unc|unp|wt|rel):/;
const xo=new Set(),lz={},cnt={};let cq=0;
function cntAsk(id){cnt[id]={rq:++cq,v:{}};vs.postMessage({type:'counts',id:id,rq:cnt[id].rq});}
function cnOf(part,id,exact){if(exact!==''&&exact!==undefined&&exact!==null)return exact;const c=cnt[id];if(!c)return part==='rel'?0:'';const v=c.v[part];return v===undefined?'\u2026':v===null?(part==='rel'?0:''):v;}
function cntSet(d){const c=cnt[d.id];if(!c||c.rq!==d.rq||!open.has(d.id)||!(d.part in {rel:1,unc:1,unp:1,wt:1,git:1}))return;
c.v[d.part]=typeof d.n==='number'&&d.n>=0?d.n:null;cntPatch(d.part,d.id);}
function cntPatch(part,id){const h=Array.from(document.querySelectorAll('[data-sec]')).find(x=>x.dataset.sec===part+':'+id);if(!h)return;
const k=part+':'+id,e=(lz[k]&&lz[k].s==='done')?cntExact(part,lz[k].data):'',n=cnOf(part,id,e),old=h.querySelector('.pill');
if(old)old.remove();h.insertAdjacentHTML('beforeend',pillBit(n));
const l=h.querySelector('.sn');h.setAttribute('aria-label',(l?l.textContent:'')+(n===''||n==='\u2026'?'':', '+n));}
function cntExact(part,d){if(part==='rel')return Array.isArray(d)?d.length:'';if(!d||(d.state&&d.state!=='ok'))return '';
return part==='unc'?d.fileTotal:part==='unp'?d.ahead:part==='wt'?d.worktrees.length:'';}
function lzLoad(key){const i=key.indexOf(':'),part=key.slice(0,i),id=key.slice(i+1);
if(lz[key])return;lz[key]={s:'loading'};
vs.postMessage(part==='rel'?{type:'related',id:id}:{type:'gitLive',id:id,part:part});}
function lzToggle(key){if(xo.has(key))xo.delete(key);else{xo.add(key);lzLoad(key);}}
function lzReset(id){delete cnt[id];wx.delete('wc:'+id);wx.delete('wm:'+id);['git','unc','unp','wt','rel'].forEach(p=>{const k=p+':'+id;xo.delete(k);delete lz[k];});}
function lzClear(){Object.keys(cnt).forEach(k=>{delete cnt[k];});xo.clear();Object.keys(lz).forEach(k=>{delete lz[k];});}
function lzData(key){const s=lz[key];return s&&s.s==='done'?s.data:null;}
/* why is the English reason from the host or worker, translated here where it is shown */
function lzFail(key,why,retry){return '<div class="none">'+esc(why?msgKnown(why):L_SIDEBAR.couldNotLoad)+(retry?'. <span class="gp" data-a="lretry" data-key="'+esc(key)+'" role="button" tabindex="0" aria-label="'+esc(L_SIDEBAR.retryAria)+'" data-tip="'+esc(L_SIDEBAR.retrySectionTip)+'">'+esc(L_SIDEBAR.retry)+'</span>':'')+'</div>';}
function lzBody(key,fn){const s=lz[key];
if(!s||s.s==='loading')return '<div class="m">'+esc(L_SIDEBAR.loading)+'</div>';
if(s.s==='fail')return lzFail(key,s.reason,true);
const d=s.data;
if(d&&d.state&&d.state!=='ok')return (d.state==='none'?'<div class="none">'+esc(d.reason?msgKnown(d.reason):L_SIDEBAR.noGitInfo)+'</div>':lzFail(key,d.reason,true))+(d.work?workBody(d.work,key.slice(key.indexOf(':')+1)):'');
return fn(d);}
function lzSec(key,label,n,fn){return xsec(key,label,n,xo.has(key)?lzBody(key,fn):'','x'+key.slice(0,key.indexOf(':')),true,xo.has(key));}
function glRow(l,v,tip){return '<div class="gr" data-tip="'+esc(tip)+'"><span class="gk">'+esc(l)+'</span><span class="gv">'+v+'</span></div>';}
const wx=new Set();
/* state and how are English codes ('removed', 'exists', 'cwd'); only the words shown for them are translated */
function wkWhen(x){return x.state==='removed'?L_SIDEBAR.createdRemoved:x.state==='exists'?L_SIDEBAR.created:x.state;}
/* the link to one open pull request: tooltip text shared by the work rows and the Pull request row */
function prTip(p){return msgFill(L_SIDEBAR.openPrInBrowser,p.number)+'\n'+p.title+'\n'+(p.draft?L_SIDEBAR.prStateOpenDraft:L_SIDEBAR.prStateOpen)+(p.review?', '+p.review:'');}
function wkPr(p){return p?' <span class="gp pr" data-a="gpr" data-n="'+p.number+'" role="button" tabindex="0" aria-label="'+esc(msgFill(L_SIDEBAR.openPr,p.number))+'" data-tip="'+esc(prTip(p))+'">#'+p.number+(p.draft?' '+esc(L_SIDEBAR.draft):'')+'</span>':'';}
function wkRow(x){const s=L_SIDEBAR,wt=x.kind==='wt';
/* x.tip, x.at, the badge and the mention notes arrive already translated by the host (chatWork.ts) */
return '<div class="gw'+(x.state==='removed'?' gone':'')+'" data-tip="'+esc((x.tip?x.tip+'\n':'')+msgFill(wt?s.worktreeNamed:s.branchNamed,x.name)+(x.branch&&x.branch!==x.name?'\n'+msgFill(s.branchNamed,x.branch):''))+'">'+esc(x.branch||x.name)+' <span class="br">'+esc(wt&&x.branch?msgFill(s.inWorktree,x.name):wt?s.worktree:s.branch)+'</span> <span class="br">'+esc(wkWhen(x)+(x.at?' '+x.at:''))+'</span>'+wkPr(x.pr)+'</div>';}
function wkMore(key,n,open,label){return '<span class="gp" data-a="wmore" data-key="'+esc(key)+'" role="button" tabindex="0" aria-expanded="'+open+'" aria-label="'+esc(label)+'" data-tip="'+esc(label)+'">'+esc(open?L_SIDEBAR.hide:label)+'</span>';}
/* how this session used a worktree or branch it did not create, noting a removed one */
function wkHow(x){const s=L_SIDEBAR,gone=x.state==='removed';
return x.how==='cwd'?(gone?s.ranInRemoved:s.ranIn):x.how==='subagent'?(gone?s.subagentRanInRemoved:s.subagentRanIn):(gone?s.rowsNameItRemoved:s.rowsNameIt);}
/* the "+N more" line under a capped list */
function moreDiv(n){return '<div class="gmore">'+esc(msgFill(L_SIDEBAR.plusMore,n))+'</div>';}
function workBody(w,id){let h='';const s=L_SIDEBAR;
if(w.badge)h+=glRow(s.createdBy,'<span data-tip="'+esc((w.created[0]&&w.created[0].tip)||w.badge)+'">'+esc(w.badge)+'</span>',s.createdByTip);
if(w.created.length){const ck='wc:'+id,all=wx.has(ck),cap=6,rows=(all?w.created:w.created.slice(0,cap)).map(wkRow).join('');
const more=w.createdTotal>cap?'<div class="gmore">'+wkMore(ck,w.createdTotal-cap,all,msgFill(s.moreCreated,w.createdTotal-cap))+(w.createdTotal>w.created.length&&all?' <span class="gmore">'+esc(msgFill(s.newestShown,w.created.length,w.createdTotal))+'</span>':'')+'</div>':'';
const made=msgPlural(w.createdTotal,s.madeHereTipOne,s.madeHereTipMany);
h+=glRow(msgFill(s.madeHere,w.createdTotal),'<div class="wk">'+rows+more+'</div>',w.createdGone?msgFill(s.madeHereRemoved,made,w.createdGone):made);}
if(w.worked.length)h+=glRow(s.alsoUsed,'<div class="wk">'+w.worked.map(x=>'<div class="gw'+(x.state==='removed'?' gone':'')+'" data-tip="'+esc(x.how==='cwd'?s.ranInWorktree:s.rowsRecordBranch)+'">'+esc(x.branch||x.name)+' <span class="br">'+esc(wkHow(x))+'</span>'+wkPr(x.pr)+'</div>').join('')+'</div>',s.alsoUsedTip);
if(w.mentionsTotal){const mk='wm:'+id,o=wx.has(mk);
h+=glRow(s.mentionsOnly,'<div class="wk">'+wkMore(mk,w.mentionsTotal,o,msgFill(s.mentionsOnlyCount,w.mentionsTotal))+(o?w.mentions.map(m=>'<div class="gw gone" data-tip="'+esc(m.note)+'">'+esc(m.name)+' <span class="br">'+esc(m.note)+'</span></div>').join('')+(w.mentionsTotal>w.mentions.length?moreDiv(w.mentionsTotal-w.mentions.length):''):'')+'</div>',s.mentionsOnlyTip);}
return h;}
function wkPrN(d){const s=new Set((d.prs||[]).map(p=>p.number));if(d.work){d.work.created.concat(d.work.worked).forEach(x=>{if(x.pr)s.add(x.pr.number);});}return s.size;}
function gitBody(d,e,id){let h='';const g=(e&&e.full&&e.git)||{prs:[],commits:[],moreCommits:0},s=L_SIDEBAR;
const bn=d.branch||s.unknown,b=d.detached?msgFill(s.detachedAt,d.sha||'HEAD'):d.noCommits?msgFill(s.branchNoCommits,bn):bn,up=d.upstream||s.upstreamBranch;
const ab=(d.ahead?' <span class="up" data-tip="'+esc(msgPlural(d.ahead,s.notPushedToOne,s.notPushedToMany,up))+'">↑'+d.ahead+'</span>':'')+(d.behind?' <span class="dn" data-tip="'+esc(msgPlural(d.behind,s.behindOne,s.behindMany,up))+'">↓'+d.behind+'</span>':'')+(d.gone?' <span class="gn" data-tip="'+esc(s.upstreamGoneTip)+'">'+esc(s.upstreamGone)+'</span>':'');
h+=glRow(s.gitBranch,'<span data-tip="'+esc(s.branchInFolderTip+(d.upstream?'\n'+msgFill(s.upstreamIs,d.upstream):''))+'">'+esc(b)+'</span>'+ab,s.branchWorkingTip);
h+=glRow(s.folder,'<span class="gp2" data-tip="'+esc(s.worktreePathUsedBy+'\n'+d.top)+'">'+esc(d.top)+'</span>',s.worktreePathUsedBy);
if(d.work&&d.work.how==='created')h+=glRow(s.resolved,'<span data-tip="'+esc(s.resolvedFromTip)+'">'+esc(s.createdByThisSession)+'</span>',s.resolvedTip);
if(d.prs.length)h+=glRow(s.pullRequest,d.prs.map(p=>'<span class="gp pr" data-a="gpr" data-n="'+p.number+'" role="button" tabindex="0" aria-label="'+esc(msgFill(s.openPr,p.number))+'" data-tip="'+esc(prTip(p))+'">#'+p.number+' '+esc(p.title)+' <span class="br">'+esc(s.prOpen)+(p.draft?' · '+esc(s.draft):'')+'</span></span>').join(''),s.pullRequestTip);
else if(d.prPending)h+='<div class="none">'+esc(s.lookingUpPrs)+'</div>';
else if(d.prNote){const why=msgKnown(d.prNote);h+='<div class="none" data-tip="'+esc(msgFill(s.prLookupFailed,why))+'">'+esc(msgFill(s.prsUnavailable,why))+'</div>';}
if(d.work)h+=workBody(d.work,id);
let m=g.prs.map(p=>gitPill('','pr','n',p.number,'#'+p.number+(p.repository?' '+p.repository:''),msgFill(s.searchPr,p.number))).join('');
m+=g.commits.map(c=>gitPill(' cm','sha','s',c.sha.slice(0,7),c.sha.slice(0,7),msgFill(s.searchCommit,c.sha.slice(0,7)),c.branch)).join('');
if(g.moreCommits>0)m+=moreSpan(g.moreCommits);
if(m)h+=glRow(s.inThisSession,'<div class="gps">'+m+'</div>',s.inThisSessionTip);
return h;}
/* the inline form of moreDiv, for the pill and file rows */
function moreSpan(n){return '<span class="gmore">'+esc(msgFill(L_SIDEBAR.plusMore,n))+'</span>';}
/* git status letters of an uncommitted file; any other letter reads as "changed" */
function stateWord(c){const s=L_SIDEBAR;return {'M':s.fileModified,'A':s.fileAdded,'D':s.fileDeleted,'R':s.fileRenamed,'?':s.fileNew}[c]||s.fileChanged;}
function uncBody(d){const s=L_SIDEBAR;if(!d.fileTotal)return '<div class="none">'+esc(s.noUncommitted)+'</div>';
const t=[d.modified?msgFill(s.modifiedCount,d.modified):'',d.staged?msgFill(s.stagedCount,d.staged):'',d.untracked?msgFill(s.newCount,d.untracked):''].filter(Boolean).join(', ');
return glRow(s.files,esc(filesN(d.fileTotal))+' <span class="gm">('+esc(t)+')</span>',msgPlural(d.fileTotal,s.notCommittedOne,s.notCommittedMany,t))
+'<div class="gfs">'+d.files.map((f,i)=>'<span class="gf" data-a="gfile" data-i="'+i+'" role="button" tabindex="0" aria-label="'+esc(msgFill(s.openPath,f.p))+'" data-tip="'+esc(msgFill(s.openPathState,f.p,stateWord(f.s)))+'"><b>'+esc(f.s)+'</b> '+esc(f.p.split(/[\\/]/).pop())+'</span>').join('')+(d.fileTotal>d.files.length?moreSpan(d.fileTotal-d.files.length):'')+'</div>';}
function unpBody(d){const s=L_SIDEBAR;if(!d.ahead)return '<div class="none">'+esc(d.detached?s.detachedNoPush:d.noCommits?s.noCommitsYet:d.gone?s.upstreamGoneTip:d.upstream?s.nothingToPush:s.noUpstream)+'</div>';
return d.commits.map(c=>'<div class="gw" data-tip="'+esc(c.sha+' '+c.subject)+'"><span class="gp2 gp" data-a="sha" data-s="'+esc(c.sha.slice(0,7))+'" role="button" tabindex="0" aria-label="'+esc(msgFill(s.findCommit,c.sha.slice(0,7)))+'" data-tip="'+esc(msgFill(s.findCommit,c.sha.slice(0,7))+'\n'+c.subject)+'">'+esc(c.sha)+'</span> '+esc(c.subject)+'</div>').join('')+(d.ahead>d.commits.length?moreDiv(d.ahead-d.commits.length):'');}
function wtBody(d){const s=L_SIDEBAR;return d.worktrees.length?'<div class="gws">'+d.worktrees.map(w=>'<div class="gw'+(w.here?' here':'')+(w.removed?' gone':'')+'" data-tip="'+esc(w.path+'\n'+(w.main?s.mainCheckout:s.linkedWorktree)+(w.removed?'\n'+s.wtCreatedRemoved:w.missing?'\n'+s.folderMissing:'')+(w.here?'\n'+s.usedByThisSession:''))+'">'+esc(w.path.split(/[\\/]/).pop()||w.path)+' <span class="br">'+esc((w.detached?s.detached:w.branch)+(w.removed?' · '+s.createdRemoved:w.created?' · '+s.createdByThisSession:w.here?' · '+s.thisSession:'')+(w.missing&&!w.removed?' · '+s.missing:''))+'</span></div>').join('')+'</div>':'<div class="none">'+esc(s.noWorktrees)+'</div>';}
function okN(key,fn){const d=lzData(key);return d&&(!d.state||d.state==='ok')?fn(d):'';}
function relBody(rel){return rel.length?rel.map(relHtml).join(''):'<div class="none">'+esc(L_SIDEBAR.noRelated)+'</div>';}
function lazyHtml(r,e){const id=r.id;
return safeSec('git',()=>{const k='git:'+id,g=(e&&e.full&&e.git)||{prs:[],commits:[],moreCommits:0};
return lzSec(k,L_SIDEBAR.secGit,cnOf('git',id,okN(k,d=>wkPrN(d)+g.prs.length+g.commits.length+g.moreCommits)),d=>gitBody(d,e,id));})
+safeSec('uncommitted',()=>lzSec('unc:'+id,L_SIDEBAR.secUncommitted,cnOf('unc',id,okN('unc:'+id,d=>d.fileTotal)),uncBody))
+safeSec('unpushed',()=>lzSec('unp:'+id,L_SIDEBAR.secUnpushed,cnOf('unp',id,okN('unp:'+id,d=>d.ahead)),unpBody))
+safeSec('worktrees',()=>lzSec('wt:'+id,L_SIDEBAR.secWorktrees,cnOf('wt',id,okN('wt:'+id,d=>d.worktrees.length)),wtBody))
+safeSec('related',()=>{const k='rel:'+id,rel=lzData(k);return lzSec(k,L_SIDEBAR.secRelated,cnOf('rel',id,Array.isArray(rel)?rel.length:''),relBody);});}
function tokRewrite(v,t){const k=t.slice(0,t.indexOf(':')).toLowerCase();let r='',at=0;
const re=/(?:^|\s)(?:(file|edited|cmd|tag|sha|pr|branch):(?:"[^"]*"?|\S*)|last:\d+(?=\s|$))|"[^"]*(?:"|$)|\S+/gi;
for(const m of v.matchAll(re)){if(!m[1]||m[1].toLowerCase()!==k)continue;
const s=m.index+m[0].length-m[0].trimStart().length;let f=m.index+m[0].length;
while(f<v.length&&/\s/.test(v[f]))f++;r+=v.slice(at,s);at=f;}
r=(r+v.slice(at)).trimEnd();return r?r+' '+t:t;}
function addTok(t){q.value=tokRewrite(q.value,t);go();}
function gitScroll(id){const n=Array.from(document.querySelectorAll('[data-sec]')).find(x=>x.dataset.sec==='git:'+id);if(n)n.scrollIntoView({block:'nearest'});}
function gitOpen(id){if(!open.has(id))openCard(id);xo.add('git:'+id);lzLoad('git:'+id);rerender();gitScroll(id);}
`;
