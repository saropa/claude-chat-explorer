// Fails the build when the sidebar Activity diagram loses its section-relative sizing, or when that sizing leaks into the browser view.
// Reads the generated CSS text of out/activityHtml.js and out/webviewActivity.js; it does not lay anything out.
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const { activitySection, activityHtml, browserPage } = require(path.join(OUT, 'activityHtml.js'));
const { ACT_CSS } = require(path.join(OUT, 'webviewActivity.js'));

const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };

// The declarations that carry the behavior, as exact text: any of them going missing changes how the diagram scales.
const SIZING = [
  ':host{display:flex;flex-direction:column;box-sizing:border-box;}', // column layout, so the diagram can take the leftover height
  ':host>svg{flex:1 1 var(--dg-basis,auto);width:100%;max-width:none;min-height:80px;max-height:var(--dg-max,50vh);}', // full width, bounded height
  '#bg,#caprow{flex:none;width:100%;max-width:100%;}', // pill and caption rows span the section at their own height
];

const section = activitySection(4000).css;
const browser = browserPage({ title: 't', fadeMs: 4000, subtitle: 's', lost: 'l', focus: { sent: 'a', done: 'b', failed: 'c' } });
const standalone = activityHtml(4000);

for (const rule of SIZING) {
  check('section CSS has ' + rule, section.includes(rule));
  check('browser view lacks ' + rule, !browser.includes(rule));
  check('standalone page lacks ' + rule, !standalone.includes(rule));
}
// The sizing must come after the shared rules it overrides, so it has to be the tail of the section CSS.
check('sizing is appended after the shared CSS', section.trimEnd().endsWith(SIZING[SIZING.length - 1]));
// The two variables are set only by the sidebar page, so the browser view must not mention them either.
check('browser view lacks the sizing variables', !browser.includes('--dg-basis') && !browser.includes('--dg-max'));
// The browser view keeps its own width cap.
check('browser view keeps its 520px cap', browser.includes('svg{max-width:min(92vw,520px);}'));
// A height chosen with the splitter reaches the shadow root through this page-level rule.
check('page CSS fills a sized section', ACT_CSS.includes('#act.sized #actd{height:100%;--dg-basis:0px;--dg-max:none}'));

if (failures.length) { console.error('check activity_size FAILED'); failures.forEach((f) => console.error('  - ' + f)); process.exit(1); }
console.log('check activity_size OK');
