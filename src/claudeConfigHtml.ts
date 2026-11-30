import { randomBytes } from 'crypto';
import { Category, ConfigReport, Level } from './claudeConfig';
import { escHtml } from './optionsForm';
import { fillPlain, localize, localizeHtml, Tr } from './l10nTable';
import { pageStrings } from './pageStrings';
import { CONFIG_STRINGS } from './stringsPanels';

const CATS: Category[] = ['bloat', 'duplication', 'redundancy', 'gaps', 'opportunities', 'risks'];

const CSS = `body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;padding:16px 24px;max-width:820px}
h1{font-size:1.4em;font-weight:600;margin:0 0 12px}h2{font-size:1.1em;font-weight:600;margin:20px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--vscode-panel-border)}h3{font-size:1em;margin:12px 0 4px}
table{border-collapse:collapse}td{padding:2px 16px 2px 0;vertical-align:top}td:first-child{color:var(--vscode-descriptionForeground)}
.f{padding:3px 0}.high{color:var(--vscode-errorForeground)}.warn{color:var(--vscode-editorWarning-foreground)}.info{color:var(--vscode-descriptionForeground)}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:4px 12px;cursor:pointer;font:inherit}
button:hover{background:var(--vscode-button-hoverBackground)}button:focus{outline:1px solid var(--vscode-focusBorder)}`;
const SCRIPT = `const vs=acquireVsCodeApi();document.getElementById('copy').addEventListener('click',()=>vs.postMessage({type:'copy'}));`;

/** One level (global or project): its facts and findings, or `none` when the level is absent. `tr` translates headings. */
function levelHtml(title: string, lv: Level | undefined, none: string, tr: Tr): string {
  const t = localizeHtml(CONFIG_STRINGS, tr); // escaped; title and none arrive unescaped and are escaped here
  if (!lv) { return `<h2>${escHtml(title)}</h2><p class="info">${escHtml(none)}</p>`; }
  const facts = lv.facts.length ? '<table>' + lv.facts.map((f) => `<tr><td>${escHtml(f.label)}</td><td>${escHtml(f.value)}</td></tr>`).join('') + '</table>' : `<p class="info">${t.nothingFound}</p>`;
  const cats = CATS.map((c) => {
    const l = lv.findings.filter((f) => f.category === c);
    // The heading is the table entry named after the category.
    return l.length ? `<h3>${t[c]}</h3>` + l.map((f) => `<div class="f ${f.severity}">${escHtml(f.text)}</div>`).join('') : '';
  }).join('');
  return `<h2>${escHtml(title)}</h2><h3>${t.facts}</h3>${facts}${cats || `<p class="info">${t.noFindings}</p>`}`;
}

/** The read-only Claude Config page. `tr`: hostTr on the host; default English. */
export function configHtml(rep: ConfigReport, tr: Tr = fillPlain): string {
  const nonce = randomBytes(18).toString('base64url');
  const t = localizeHtml(CONFIG_STRINGS, tr); // for the page's own markup
  const plain = localize(CONFIG_STRINGS, tr); // unescaped: levelHtml escapes its title and none text itself
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${t.title}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1"><style nonce="${nonce}">${CSS}</style></head><body>
<h1>${t.heading}</h1><button type="button" id="copy">${t.copy}</button>
${levelHtml(plain.global, rep.global, '', tr)}${levelHtml(plain.project, rep.project, plain.noWorkspace, tr)}
<script nonce="${nonce}">${pageStrings('config', tr)}${SCRIPT}</script></body></html>`;
}
