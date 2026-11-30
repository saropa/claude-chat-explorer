import { randomBytes } from 'crypto';
import { OW_CSS } from './openWorkCss';
import { OW_SCRIPT } from './openWorkJs';
import { POP_CSS, TIP_CSS } from './webviewPop';
import { fillPlain, localizeHtml, msgFill, Tr } from './l10nTable';
import { pageStrings } from './pageStrings';
import { STATUS_STRINGS } from './stringsStatus';

/** English title of the page and its panel (the host passes it through hostTr). */
export const OW_TITLE = STATUS_STRINGS.title;

/** The Project status page (command id and tab type stay openWork): header (one row of controls), status lines, the tables, the tooltip box and the script. */
export function openWorkHtml(version = '', tr: Tr = fillPlain): string { // tr: the host passes hostTr; default English
  const ver = /^[\w.+-]{1,32}$/.test(version) ? `<sub class="ver">v${version}</sub>` : '';
  const nonce = randomBytes(18).toString('base64url');
  const t = localizeHtml(STATUS_STRINGS, tr); // escaped for element text and double-quoted attributes
  // One shortcut list entry. Key names are not translated; only the "or" between two of them is.
  const key = (name: string, what: string): string => `<dt>${name}</dt><dd>${what}</dd>`;
  const either = (a: string, b: string): string => msgFill(t.keyOr, a, b);
  const keys = key(either('j', 'Down'), t.keyNext) + key(either('k', 'Up'), t.keyPrevious) + key('Home, End', t.keyFirstLast) + key('Enter', t.keyOpen)
    + key(either('Space', 'Right'), t.keyExpand) + key('Left', t.keyCollapse) + key('/', t.keyFilter) + key('Esc', t.keyClose) + key('?', t.keyHelp);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${t.title}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">${OW_CSS}${POP_CSS}${TIP_CSS}</style></head><body>
<div id="wrap">
<header id="hd">
<div class="hr" id="ctl"><h1 id="ttl">${t.title}${ver}</h1>
<div class="hr" id="fr" role="search" aria-label="${t.filterRows}"><input type="search" id="fq" class="fx" placeholder="${t.filterPlaceholder}" aria-label="${t.filterLabel}" maxlength="80" autocomplete="off" spellcheck="false">
<div class="pw"><button type="button" class="gb" id="vwb" data-tip="${t.viewButtonTip}" aria-label="${t.view}" aria-haspopup="true" aria-expanded="false" aria-controls="vwm"><span>${t.view}</span><span id="flc" class="pill" hidden>0</span><span aria-hidden="true">▾</span></button>
<div id="vwm" class="pop" role="group" aria-label="${t.view}" hidden><div id="srm" role="group" aria-label="${t.sortRowsBy}"></div><div class="pt">${t.density}</div><div id="dnm" role="group" aria-label="${t.density}"></div><div class="pt">${t.showOnlyRows}</div><div id="fch"></div></div></div></div>
<span class="sp"></span>
<button type="button" class="ab ib" id="rf" data-a="refresh" title="${t.refreshHtmlTip}" aria-label="${t.refresh}"><svg class="ic" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 11-1.6-3.7M13 2.5v3h-3"/></svg></button>
<div class="pw"><button type="button" class="gb ib" id="mob" data-tip="${t.moreButtonTip}" aria-label="${t.more}" aria-haspopup="true" aria-expanded="false" aria-controls="mom">⋯</button>
<div id="mom" class="pop" role="group" aria-label="${t.more}" hidden>
<button type="button" id="smb" data-a="summary" title="${t.copySummaryTip}" aria-label="${t.copySummary}"><svg class="ic" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="2.5" width="10" height="11" rx="1"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg><span>${t.copySummary}</span></button>
<button type="button" id="shb" aria-haspopup="true" aria-expanded="false" aria-controls="shm" title="${t.shortcuts}"><span>${t.shortcuts}</span></button>
<button type="button" class="gst g-off" id="ghs" data-a="ghs" data-g="off" data-tip="${t.githubConnection}" aria-label="${t.githubConnection}"><span class="gd" aria-hidden="true"></span><span id="ght">GitHub</span></button>
<button type="button" class="chip" id="dnb" data-a="showdone" aria-pressed="false" data-tip="${t.showDoneTip}" hidden>${t.showDone}</button></div>
<div id="shm" class="pop" role="group" aria-label="${t.shortcuts}" hidden><div class="pt">${t.shortcuts}</div><dl class="kb">${keys}</dl></div></div>
</div>
<div id="ixs" role="status" hidden><span>${t.indexing}</span><span>${t.indexingNote}</span><span class="ixp"><i></i></span><button type="button" class="ab ib" data-a="retry" aria-label="${t.retryList}" title="${t.retryList}"><svg class="ic" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 11-1.6-3.7M13 2.5v3h-3"/></svg></button></div>
<div id="prog" class="sub" role="progressbar" aria-label="${t.progress}" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-valuetext="" hidden></div>
<div id="note" class="sub"></div>
</header>
<main id="body" aria-busy="true"></main>
</div>
<div id="live" class="vh" role="status" aria-live="polite"></div>
<div id="tip" role="tooltip" hidden></div>
<script nonce="${nonce}">${pageStrings('status', tr)}${OW_SCRIPT}</script></body></html>`;
}
