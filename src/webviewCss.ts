import { CHAT_PALETTE } from './chatColors';
import { DOT_ANIM_CSS } from './dotCss';
export const CSS = String.raw`
button,input,select{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);font-weight:normal;line-height:normal}
body{padding:6px 0;line-height:normal;font-weight:normal;color:var(--vscode-foreground);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}
.top{padding:0 8px}
/* Filled secondary (muted) button, not a label: theme secondary button colors, full width so it reads as an action. */
.pbtn{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;box-sizing:border-box;margin-top:6px;padding:4px 12px;border:1px solid var(--vscode-contrastBorder,transparent);border-radius:2px;cursor:pointer;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
/* two buttons share the row equally; min-width:0 lets labels shrink in a narrow sidebar */
.prow{display:flex;gap:6px}.prow .pbtn{flex:1 1 0;min-width:0;width:auto}
.pbtn:hover{background:var(--vscode-button-secondaryHoverBackground)}
.pbtn:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}#smb .top{padding-top:6px}
.box{position:relative}
input[type=text]{width:100%;height:26px;box-sizing:border-box;padding:4px 118px 4px 6px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:2px;outline:none;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}
input[type=text]::placeholder{color:var(--vscode-input-placeholderForeground)}
input[type=text]:focus{border-color:var(--vscode-focusBorder);outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
input.bad{border-color:var(--vscode-inputValidation-errorBorder)}
.opts{position:absolute;right:2px;top:2px;display:flex;gap:1px}
.opt{width:22px;height:20px;padding:0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;cursor:pointer;background:transparent;color:var(--vscode-foreground);border:1px solid transparent;border-radius:3px;font-family:var(--vscode-font-family);font-size:calc(var(--vscode-font-size) - 1px);font-weight:400}
.clr{position:absolute;right:96px;top:4px;width:18px;height:18px;padding:0;display:flex;align-items:center;justify-content:center;border:none;border-radius:3px;background:transparent;color:var(--vscode-input-foreground);cursor:pointer;opacity:.8}
.clr:hover{opacity:1;background:var(--vscode-inputOption-hoverBackground,var(--vscode-toolbar-hoverBackground))}
#q:placeholder-shown~.clr{display:none}
.opt:hover{background:var(--vscode-inputOption-hoverBackground,var(--vscode-toolbar-hoverBackground))}
.opt.on{background:var(--vscode-inputOption-activeBackground);border-color:var(--vscode-inputOption-activeBorder,transparent);color:var(--vscode-inputOption-activeForeground)}
.opt u{text-decoration:underline}
.opt:disabled{opacity:.4;cursor:default}
.opt:disabled:hover{background:transparent}
#err{display:none;margin-top:-1px;padding:3px 6px;background:var(--vscode-inputValidation-errorBackground);border:1px solid var(--vscode-inputValidation-errorBorder);color:var(--vscode-inputValidation-errorForeground,var(--vscode-foreground))}
#ixb{margin:0 0 6px;color:var(--vscode-descriptionForeground)}
#ixb[hidden]{display:none}
.ixp{position:relative;height:2px;margin-top:3px;overflow:hidden;background:var(--vscode-widget-border,transparent)}
.ixp i{position:absolute;top:0;bottom:0;width:30%;background:var(--vscode-progressBar-background);animation:slide 1.2s linear infinite}
#bar{position:relative;height:2px;margin-top:2px;overflow:hidden;visibility:hidden}
#bar.on{visibility:visible}
#bar i{position:absolute;top:0;bottom:0;width:30%;background:var(--vscode-progressBar-background);animation:slide 1.2s linear infinite}
@keyframes slide{0%{left:-30%}100%{left:100%}}
#status{margin:2px 0;padding:0 10px;color:var(--vscode-descriptionForeground);}
#status:empty{display:none}
/* #nmlive is the screen-reader-only live region of the no-match notice: hidden by clipping, not display:none, which would silence it */
#status.vh,#nmlive{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
#ah{margin:2px 0 0;color:var(--vscode-descriptionForeground)}
#ah[hidden]{display:none}
.osep{height:0;margin:3px 10px;border-top:1px solid var(--vscode-widget-border,var(--vscode-descriptionForeground));opacity:.35}
/* no-match notice: one bold line closed by a rule, with equal padding, so it cannot be read as part of the rows under it; .nmh captions those rows. contrastBorder comes first because only high-contrast themes set it, and the rule must stay visible there; the other tokens follow because many themes leave widget-border unset. */
.nm{padding:6px 10px;font-weight:600;border-bottom:1px solid var(--vscode-contrastBorder,var(--vscode-widget-border,var(--vscode-descriptionForeground)))}
.nmh{padding:4px 10px 2px;color:var(--vscode-descriptionForeground);font-size:calc(var(--vscode-font-size) - 1px)}
.sm{flex:1;min-width:0;text-align:right;text-transform:none;letter-spacing:0;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#res.stale{opacity:.4;pointer-events:none}
#pin:empty+#list>.sl:first-child,#pin>.sl:first-child{margin-top:0;border-top:none}
.sl,.gh{display:flex;align-items:center;gap:4px;padding:4px 8px 4px 6px;cursor:pointer;user-select:none;color:var(--vscode-descriptionForeground)}
.sl{margin-top:6px;border-top:1px solid var(--vscode-widget-border,transparent);font-weight:400;font-size:calc(var(--vscode-font-size) - 1px)}
.gh{font-weight:normal}
.sl:hover,.gh:hover,.sl:focus-visible,.gh:focus-visible{color:var(--vscode-foreground);outline:none}
.chev{width:16px;height:16px;flex:none;transition:transform .12s}
.open>.chev,.on>.chev{transform:rotate(90deg)}
.pill{margin-left:auto;flex:none;min-width:18px;box-sizing:border-box;padding:0 6px;border-radius:9px;font-weight:400;line-height:16px;letter-spacing:0;text-align:center;text-transform:none;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.r{outline:none}
.rh:hover{background:var(--vscode-list-hoverBackground)}
.r.cur>.rh{background:var(--vscode-list-inactiveSelectionBackground);color:var(--vscode-list-inactiveSelectionForeground)}
html:not(.nf) .r.cur>.rh{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}
.r.cur .hd .t{font-weight:600}
/* All-chats Activity mode: the chat's colour as a bar on the left edge of its row (same colour as its glow on the diagram) */
.r.cc>.rh{box-shadow:inset 3px 0 0 var(--cc)}
.r:focus-visible>.rh,.rr:focus-visible{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}
.hd,.rr{display:flex;align-items:center;gap:6px;min-height:28px;padding:0 8px 0 10px;cursor:pointer;box-sizing:border-box}
.rr{min-height:24px;padding-left:2px;}
.dot{--dc:var(--vscode-descriptionForeground,#9d9d9d);width:8px;height:8px;border-radius:50%;flex:none;box-sizing:border-box;background:var(--dc)}
.dot.idle{opacity:.4}
.dot.none{visibility:hidden}
/* Hover/focus hides the row meta so the action buttons can use that space, but not the ring slot: it holds the status dot, which must stay visible (and keep its tooltip) while the row is hovered or focused. */
.rh:hover .hd .rc>:not(.rs),.r:focus-within .hd .rc>:not(.rs){visibility:hidden}
.dot,.rs{--k-running:#89d185;--k-waiting:#3b82f6;--k-unread:#d97757;--k-background:#b180d7;--k-idle:#9d9d9d}
.dot.running{--dc:var(--k-running)}
.dot.waiting{--dc:var(--k-waiting)}
.dot.unread{--dc:var(--k-unread)}
.dot.background{--dc:var(--k-background)}
.t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* .pj is now a folder icon (full name in the tooltip), so it needs a fixed icon box instead of an ellipsis width */
.pj{display:inline-flex;align-items:center;flex:none;opacity:.75;color:var(--vscode-descriptionForeground)}
.pj svg{width:12px;height:12px}
.tm{flex:none;min-width:22px;text-align:right;font-size:calc(var(--vscode-font-size) - 2px);color:var(--vscode-descriptionForeground)}
.r:focus-visible>.rh .tm,.r:focus-visible>.rh .s,.r:focus-visible>.rh .pj,.rr:focus-visible .tm{color:inherit;opacity:.85}
/* Ring slot geometry, defined once: --rs is the slot size (the ring svg and the .rs box), --rg the gap between .rc items. Every offset that depends on the slot derives from these two, so changing either keeps the hover actions, chevron and open-row alignment correct. */
:root{--rs:16px;--rg:6px}
/* --rw: the space the slot takes at the right end of .rc (slot plus the gap before it), derived rather than a literal. The hover actions and chevron sit that far left so they never cover the always-visible slot. */
.hd{--cw:16px;--rw:calc(var(--rs) + var(--rg));position:relative;padding-right:4px}
.ia{display:none;position:absolute;right:calc(var(--cw) + 6px + var(--rw));top:50%;transform:translateY(-50%);align-items:center;gap:2px}
.rh:hover .ia,.r:focus-within .ia{display:flex}
.rh:hover .hd .t,.r:focus-within .hd .t{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 78px),transparent calc(100% - 60px));mask-image:linear-gradient(to right,#000 calc(100% - 78px),transparent calc(100% - 60px))}
.ic{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;padding:0;border:none;border-radius:3px;background:transparent;color:var(--vscode-descriptionForeground);cursor:pointer;line-height:1}
.ic[data-a=exp]{width:var(--cw);height:24px;position:absolute;right:calc(4px + var(--rw));top:50%;transform:translateY(-50%);opacity:0}
.rh:hover .ic[data-a=exp],.r:focus-within .ic[data-a=exp],.ic[data-a=exp]:focus-visible{opacity:1}
.ic:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
.ic.tg svg{width:13px;height:13px}
.ic:hover{color:var(--vscode-foreground);background:var(--vscode-toolbar-hoverBackground)}
.ic.pn.on{color:var(--vscode-charts-yellow,var(--vscode-foreground))}
.chips{display:flex;gap:3px;flex:none;max-width:45%;overflow:hidden}
.chips:empty{display:none}
.chip,.fp{display:inline-flex;align-items:center;gap:3px;padding:0 6px;border-radius:8px;line-height:15px;white-space:nowrap;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.chip{cursor:pointer}
.chip.on{outline:1px solid var(--vscode-focusBorder)}
.cx{font-weight:normal;opacity:.7;cursor:pointer}
.cx:hover{opacity:1}
.fp{max-width:100%;overflow:hidden;text-overflow:ellipsis;font-family:var(--vscode-editor-font-family);background:var(--vscode-editorWidget-background,var(--vscode-badge-background));color:var(--vscode-descriptionForeground);border:1px solid var(--vscode-widget-border,transparent)}
.fp.ed{color:var(--vscode-foreground)}
.m{color:var(--vscode-descriptionForeground);}
.fi{font-family:var(--vscode-editor-font-family);word-break:break-all;color:var(--vscode-descriptionForeground)}
mark{background:var(--vscode-editor-findMatchHighlightBackground);color:inherit}
a{color:var(--vscode-textLink-foreground);cursor:pointer}
` + DOT_ANIM_CSS + CHAT_PALETTE.map((c, i) => `.cc${i}{--cc:${c}}`).join('');
