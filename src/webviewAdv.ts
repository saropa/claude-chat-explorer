import { fillPlain, localizeHtml, Tr } from './l10nTable';
import { SIDEBAR_STRINGS } from './stringsSidebar';

/** Search details: an ellipsis toggle under the search box that shows the When, Messages and scope rows (label left, control right). Sort and status live in the header icons. */
export function advHtml(tr: Tr = fillPlain): string { // tr: the page translator
  const t = localizeHtml(SIDEBAR_STRINGS, tr);
  return `<div class="advr"><button type="button" class="opt" id="advb" title="${t.toggleDetails}" aria-label="${t.toggleDetails}" aria-expanded="false" aria-controls="adv"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="3.500" cy="8" r="1.200" fill="currentColor"/><circle cx="8" cy="8" r="1.200" fill="currentColor"/><circle cx="12.500" cy="8" r="1.200" fill="currentColor"/></svg><span class="advn" id="advn" hidden></span></button></div>
<div id="adv" hidden>
<label class="ar2" for="when" title="${t.whenTip}"><span class="lb2">${t.whenLabel}</span><select id="when" aria-label="${t.whenLabel}" title="${t.whenTip}"><option value="any">${t.whenAny}</option><option value="1h">${t.when1h}</option><option value="2h">${t.when2h}</option><option value="4h">${t.when4h}</option><option value="8h">${t.when8h}</option><option value="today">${t.whenToday}</option><option value="week" title="${t.whenWeekTip}">${t.whenWeek}</option><option value="workweek" title="${t.whenWorkWeekTip}">${t.whenWorkWeek}</option><option value="month">${t.whenMonth}</option></select></label>
<label class="ar2" for="msgs" title="${t.msgsTip}"><span class="lb2">${t.msgsLabel}</span><select id="msgs" aria-label="${t.msgsLabel}" title="${t.msgsTip}"><option value="0">${t.msgsAll}</option><option value="10">${t.msgs10}</option><option value="25">${t.msgs25}</option><option value="50">${t.msgs50}</option><option value="100">${t.msgs100}</option></select></label>
<label class="ar2" for="frm" title="${t.fromTip}"><span class="lb2">${t.fromLabel}</span><select id="frm" aria-label="${t.fromLabel}" title="${t.fromTip}"><option value="both">${t.fromBoth}</option><option value="you">${t.fromYou}</option><option value="agent">${t.fromAgent}</option></select></label>
<div class="ar2" role="group" aria-labelledby="lbsc" title="${t.scopeTip}"><span class="lb2" id="lbsc">${t.scopeLabel}</span><div class="scr"><label class="al" title="${t.subsTip}"><input type="checkbox" id="subs" checked> ${t.subs}</label><label class="al" title="${t.archiveScopeTip}"><input type="checkbox" id="arc"> ${t.archiveScope}</label><label class="al" title="${t.externalTip}"><input type="checkbox" id="all"> ${t.external}</label></div></div>
</div>`;
}

export const ADV_CSS = String.raw`
.advr{display:flex;justify-content:flex-end;height:20px;margin-top:4px}
#advb{width:auto;min-width:22px;height:18px;padding:0 3px;gap:3px}
#advb.on{background:var(--vscode-inputOption-activeBackground);border-color:var(--vscode-inputOption-activeBorder,transparent)}
.advn{font-size:calc(var(--vscode-font-size) - 2px);min-width:12px;box-sizing:border-box;padding:0 3px;border-radius:7px;line-height:14px;text-align:center;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.advn[hidden]{display:none}
#adv{padding-bottom:6px}
#adv[hidden]{display:none}
.ar2{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);align-items:center;gap:0 8px;margin:0;padding:6px 0 0}
#adv .ar2:first-child{padding-top:2px}
.lb2{display:block;margin:0;line-height:16px;color:var(--vscode-descriptionForeground)}
#adv select{display:block;width:100%;min-width:0;height:26px;box-sizing:border-box;padding:0 4px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:2px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);outline:none;text-overflow:ellipsis}
.scr{display:flex;flex-wrap:wrap;align-items:center;gap:0 12px;min-width:0}
.al{display:inline-flex;align-items:center;gap:4px;min-height:24px;cursor:pointer}
.al input{margin:0;width:13px;height:13px}
#adv select:focus{border-color:var(--vscode-focusBorder);outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
#adv select option{color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-listBackground,var(--vscode-dropdown-background))}
@media (max-width:219px){.ar2{grid-template-columns:minmax(0,1fr);gap:2px 0}}
`;

export const ADV_JS = String.raw`
const advb=$('advb'),adv=$('adv'),advn=$('advn');
function selTxt(el){return el.options[el.selectedIndex].text.toLowerCase();}
function advList(){const l=[];if(when.value!=='any')l.push(msgFill(L_SIDEBAR.chipWhen,selTxt(when)));if(msgSel.value!=='0')l.push(msgFill(L_SIDEBAR.chipMsgs,selTxt(msgSel)));if(frm.value!=='both')l.push(msgFill(L_SIDEBAR.chipFrom,selTxt(frm)));
if(!subs.checked)l.push(L_SIDEBAR.chipSubsOff);if(arc.checked)l.push(L_SIDEBAR.chipArchiveOn);if(all.checked)l.push(L_SIDEBAR.chipExternal);return l;}
function advSync(){const l=advList(),n=l.length,o=!adv.hidden,t=msgFill(L_SIDEBAR.hiddenSettings,l.join(', '));
advb.setAttribute('aria-expanded',o?'true':'false');advb.classList.toggle('on',o);
advn.hidden=o||!n;advn.textContent=n;
advb.title=!o&&n?msgFill(L_SIDEBAR.toggleDetailsChanged,t):L_SIDEBAR.toggleDetails;advn.title=t;}
function setOpts(w,l,f){when.value=w||'any';if(when.value!==(w||'any'))when.value='any';msgSel.value=String(l||0);if(msgSel.value!==String(l||0))msgSel.value='0';f=f==='claude'?'agent':f;frm.value=f||'both';if(frm.value!==(f||'both'))frm.value='both';advSync();}
function advSet(o,save){adv.hidden=!o;advSync();if(save)vs.postMessage({type:'advOpen',open:o});}
advb.addEventListener('click',()=>advSet(adv.hidden,true));
[when,msgSel,frm,all,subs,arc].forEach(e=>e.addEventListener('change',advSync));
advSync();
`;
