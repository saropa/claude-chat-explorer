/** The one results summary line under the search inputs, like VS Code Search: "x results in y chats - Open in editor". */
export const SUM_HTML = `<div id="sum" role="status" aria-live="polite" hidden></div>`;

export const SUM_CSS = String.raw`
#sum{margin:6px 0 0;color:var(--vscode-descriptionForeground)}
#sum[hidden]{display:none}
#sum a{color:var(--vscode-textLink-foreground);text-decoration:none}
#sum a:hover{color:var(--vscode-textLink-activeForeground,var(--vscode-textLink-foreground));text-decoration:underline}
#sum a:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
.fp,.fi,.gp.cm,.gp2{font-size:var(--vscode-editor-font-size)}
`;

/** Webview script: builds the line from the totals and posts the open-in-editor request. Loaded after the core script. */
export const SUM_JS = String.raw`
const sumEl=$('sum');
function sumCounts(){const rs=lastRs;
const hits=tot?tot.totalHits:rs.reduce((a,r)=>a+(r.hits||0),0),chats=tot?tot.totalChats:rs.length;
/* {0} of msgPlural is the raw count that picks the form; {1} is the same count with thousands separators, which the text shows */
const x=tot&&tot.hitsCapped?msgFill(L_SIDEBAR.sumResultsCapped,nf(1000000)):msgPlural(hits,L_SIDEBAR.sumResultsOne,L_SIDEBAR.sumResultsMany,nf(hits));
return msgFill(L_SIDEBAR.sumIn,x,msgPlural(chats,L_SIDEBAR.sumSessionsOne,L_SIDEBAR.sumSessionsMany,nf(chats)));}
function fromNow(){const m=/(?:^|\s)from:(you|agent|claude|both)(?=\s|$)/i.exec(q.value);const v=m?m[1].toLowerCase():frm.value;return v==='claude'?'agent':v;}
function fromNote(){const f=fromNow();return f==='you'?' · '+L_SIDEBAR.fromYouOnly:f==='agent'?' · '+L_SIDEBAR.fromAgentOnly:'';}
function sumHide(){sumEl.hidden=true;sumEl.textContent='';}
function sumSync(){const has=!!q.value.trim()&&!!lastQ;
if(!has||err.style.display==='block'){sumHide();return;}
if(busy){sumEl.hidden=!lastMsg;sumEl.textContent=lastMsg;return;}
if(!hasResults){sumHide();return;}
sumEl.hidden=false;sumEl.innerHTML=esc(sumCounts())+esc(fromNote())+' - <a id="oie" role="button" tabindex="0" title="'+esc(L_SIDEBAR.openInEditorTip)+'">'+esc(L_SIDEBAR.openInEditor)+'</a>';}
function openEd(){recordHist(true);vs.postMessage(Object.assign({type:'openEditor',statuses:Array.from(stOn)},cur()));}
sumEl.addEventListener('click',e=>{if(e.target.closest('#oie')){e.preventDefault();openEd();}});
q.addEventListener('input',sumSync);
`;
