/** Webview: the file icon on result rows of file: and edited: searches, and its tooltip. Shares top-level scope with webviewJs. */
export const TOUCH_CSS = String.raw`
:root{--ti:13px}
.tc{display:inline-flex;flex:none;color:var(--vscode-descriptionForeground)}
.tc svg{width:var(--ti);height:var(--ti)}
.tc.ed{color:var(--vscode-charts-green,var(--vscode-foreground))}
/* The icon must stay hoverable for its tooltip, so unlike the other row details it is not hidden on row hover or focus, and the hover actions and chevron move left by its width (through --rw) so they never cover it. */
.rh:hover .hd .rc>.tc,.r:focus-within .hd .rc>.tc{visibility:visible}
.hd.tch{--rw:calc(var(--rs) + var(--ti) + 2 * var(--rg))}
`;

export const TOUCH_JS = String.raw`
const TOUCH_TIP_MAX=10; /* paths listed per kind before the rest is counted, so the tooltip stays on screen */
/* r.touched holds the stored paths per kind; each kind present gets its own heading, so a chat with several kinds loses none of them. A mention has a heading only: no file tool call, so no real path to show. */
function touchGroups(r){const t=r.touched,s=L_SIDEBAR;if(!t)return [];
const g=[[s.touchEditedHead,t.edited],[s.touchReadHead,t.read]].filter(x=>x[1].length);
if(t.mentioned)g.push([s.touchMentionedHead,[]]);return g;}
function touchMore(g){return g[1].length>TOUCH_TIP_MAX?msgFill(L_SIDEBAR.plusMore,g[1].length-TOUCH_TIP_MAX):'';}
/* the accessible name carries the same words and paths as the tooltip, as plain lines */
function touchLabel(r){return touchGroups(r).map(g=>[g[0]].concat(g[1].slice(0,TOUCH_TIP_MAX),touchMore(g)).filter(Boolean).join('\n')).join('\n');}
function tipTouch(r){return touchGroups(r).map(g=>{const m=touchMore(g);
return '<b>'+esc(g[0])+'</b>'+g[1].slice(0,TOUCH_TIP_MAX).map(p=>'<p class="tsm">'+esc(p)+'</p>').join('')+(m?'<p class="nt">'+esc(m)+'</p>':'');}).join('');}
/* r.touch stays an English code and picks the icon: pencil (edited or written), eye (read or searched), speech bubble (only mentioned) */
function touchIcon(r){if(!r.touch)return '';
const d=r.touch==='edited'?'<path d="M10.500 2.500l3 3-8 8h-3v-3zM9 4l3 3"/>'
:r.touch==='read'?'<path d="M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="2"/>'
:'<path d="M2.500 3h11v8h-6l-3 2.500V11h-2z"/>';
return '<span class="tc'+(r.touch==='edited'?' ed':'')+'" role="img" aria-label="'+esc(touchLabel(r))+'" data-tip="k:touch"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">'+d+'</svg></span>';}
`;
