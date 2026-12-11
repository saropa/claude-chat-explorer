import { randomBytes } from 'crypto';
import { CSS } from './webviewCss';
import { SORT_CSS } from './webviewSort';
import { LAYOUT_CSS } from './webviewLayout';
import { GIT_CSS } from './webviewGit';
import { SCRIPT } from './webviewJs';
import { STATUS_CSS } from './webviewStatus';
import { ARCH_CSS } from './webviewArchive';
import { EXPAND_CSS } from './webviewExpandCss';
import { CAP_CSS } from './webviewCap';
import { ADV_CSS, advHtml } from './webviewAdv';
import { ROWS_CSS } from './webviewRows';
import { TIP_CSS } from './webviewTip';
import { POP_CSS } from './webviewPop';
import { CTX_CSS } from './webviewCtx';
import { TOUCH_CSS } from './webviewTouch';
import { SUM_CSS, SUM_HTML } from './webviewSum';
import { ACCT_CSS, acctHtml } from './webviewAcct';
import { WEB_BODY, WEB_CSS, webHtml } from './webviewWeb';
import { SM_CSS, smMenuHtml, SM_MENU_JS } from './webviewSm';
import { ACT_CSS, actHtml, actScript } from './webviewActivity';
import { fillPlain, localizeHtml, Tr } from './l10nTable';
import { pageStrings } from './pageStrings';
import { SIDEBAR_STRINGS } from './stringsSidebar';
import { DIGEST_CSS } from './webviewDigest';
import { DEAD_CSS, deadHtml } from './webviewDead';

export const NAME = 'Saropa Chats';

/**
 * `fadeMs`: how long an Activity flash fades (setting `activity.fadeMs`).
 * `tr`: translates the page's string tables; the host passes hostTr, and without it the page reads in English.
 */
export function html(fadeMs = 4000, tr: Tr = fillPlain): string {
  const nonce = randomBytes(18).toString('base64url');
  // Translated and HTML-escaped once; every value below sits in element text or a double-quoted attribute.
  const t = localizeHtml(SIDEBAR_STRINGS, tr);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${NAME}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">${CSS}${GIT_CSS}${STATUS_CSS}${SORT_CSS}${LAYOUT_CSS}${ARCH_CSS}${CAP_CSS}${ADV_CSS}${EXPAND_CSS}${ROWS_CSS}${TIP_CSS}${POP_CSS}${CTX_CSS}${TOUCH_CSS}${SUM_CSS}${WEB_CSS}${ACCT_CSS}${ACT_CSS}${SM_CSS}${DIGEST_CSS}${DEAD_CSS}</style></head><body>
<div id="hdr"><div class="top">
${acctHtml(tr)}
${webHtml(tr)}
</div></div>
<div id="sb"><div id="ixb" hidden><div id="ixt"></div><div class="ixp"><i></i></div></div><div id="bar"><i></i></div><div id="cap"></div><div id="dgw" role="status" hidden></div><div id="status" role="status" aria-live="polite"></div><div id="nmlive" role="status" aria-live="polite" aria-atomic="true"></div></div>
<div id="sm"><div id="smhr"><button type="button" id="smh" aria-expanded="true" aria-controls="smb" title="${t.sessionManagerToggle}"><svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>${t.sessionManager}</button>${smMenuHtml(tr)}</div><div id="smb">
<div class="top prow"><button type="button" id="ns" class="pbtn" title="${t.newSessionTip}" aria-label="${t.newSession}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>${t.newSession}</button><button type="button" id="cu" class="pbtn" title="${t.cleanUpTip}" aria-label="${t.cleanUpAria}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 4h12M6 4V2.5h4V4M4 4l.7 9h6.6L12 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>${t.cleanUp}</button></div>
<div class="top">
<div class="srow"><div class="box">
<input type="text" id="q" placeholder="${t.search}" aria-label="${t.searchAria}" title="${t.searchTip}" autofocus>
<button type="button" class="clr" id="qx" title="${t.clearSearch}" aria-label="${t.clearSearch}"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 8.707l3.646 3.647.708-.707L8.707 8l3.647-3.646-.707-.708L8 7.293 4.354 3.646l-.707.708L7.293 8l-3.646 3.646.707.708L8 8.707z"/></svg></button>
<div class="opts">
<button class="opt" id="cs" title="${t.matchCaseTip}" aria-label="${t.matchCase}" aria-pressed="false">Aa</button>
<button class="opt" id="ww" title="${t.wholeWordTip}" aria-label="${t.wholeWord}" aria-pressed="false"><u>ab</u></button>
<button class="opt" id="any" title="${t.anyOrderTip}" aria-label="${t.anyOrder}" aria-pressed="false"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 4.5h2.5c3 0 4 7 7 7H13M2 11.5h2.5c1 0 1.800-1 2.500-2.200M9 6.700C9.700 5.600 10.400 4.500 11.500 4.500H13M11.500 2.800L13.200 4.500l-1.700 1.700M11.500 9.800l1.700 1.700-1.700 1.700" fill="none" stroke="currentColor" stroke-width="1.300" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<button class="opt" id="re" title="${t.regexTip}" aria-label="${t.regex}" aria-pressed="false">.*</button>
</div></div>
</div>
<div id="ah" hidden title="${t.recallTip}">${t.recallHint}</div>
${advHtml(tr)}
<div id="err"></div>
<div id="hint" hidden>${t.typeTwo}</div>
${SUM_HTML}
<datalist id="tl"></datalist>
</div>
<div id="frow"></div>
${deadHtml(tr)}
<div id="res"><div id="pin"></div><div id="list"></div><div id="arch"></div></div>
</div></div>
${actHtml(tr)}
${WEB_BODY}
<div id="tip" role="tooltip" hidden></div>
<div id="ctxp" class="pop tipc" role="dialog" aria-labelledby="ctxh" tabindex="-1" hidden></div>
<script nonce="${nonce}">${pageStrings('sidebar', tr)}${SCRIPT}</script>
<script nonce="${nonce}">${actScript(fadeMs, tr)}</script>
<script nonce="${nonce}">${SM_MENU_JS}</script></body></html>`;
}
