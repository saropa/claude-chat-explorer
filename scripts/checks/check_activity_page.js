// Fails the build when the Activity page script mishandles its caption. Runs the real page script (out/activityHtml.js) in the stub DOM
// of webview_harness.js with its fake clock (the caption is throttled to two paints a second, so every step advances the clock past 500 ms)
// and feeds it host messages: the idle caption, live captions, end / wait / reset events, and the click-to-focus state of the sidebar section.
const path = require('path');
const { createHarness, mkEl } = require('./webview_harness');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const { activityHtml, activitySection, captionHtml } = require(path.join(OUT, 'activityHtml.js'));
const { IDLE_STRINGS } = require(path.join(OUT, 'activityIdle.js')); // expected wording is read from the one string table, never retyped
const { pageStrings } = require(path.join(OUT, 'pageStrings.js')); // L_ACT and the msg* helpers the section script reads from its host page
const { CHAT_PALETTE } = require(path.join(OUT, 'chatColors.js')); // the list stripe colours the diagram must reuse

/**
 * The harness's document.querySelector returns null; the Activity script looks up its groups by selector (and the stand-in core),
 * so each selector gets one stable stub element. Without this `wait` (which needs grp(g)) would be skipped and the check would prove nothing.
 */
function withGroups(h) {
  const bySel = new Map();
  h.document.querySelector = (sel) => { if (!bySel.has(sel)) { bySel.set(sel, mkEl('')); } return bySel.get(sel); };
  // The wake handler clears every '.wait' element through querySelectorAll. The stub returned nothing, so a check of wake could not fail;
  // this answers that one selector (and only it) with the stub elements that currently carry the class.
  const qsa = h.document.querySelectorAll;
  h.document.querySelectorAll = (sel) => (sel === '.wait' ? [...bySel.values()].filter((e) => e.classList.contains('wait')) : qsa ? qsa.call(h.document, sel) : []);
  return h;
}

// ---- 1. Standalone page (no host to ask): idle vs live caption ordering. ----
{
  const h = withGroups(createHarness({ page: activityHtml(4000), name: 'activity_page' }));
  h.start();
  const cap = h.els.get('cap');
  const tick = () => h.advance(600); // past the 500 ms caption throttle
  const ev = (...events) => h.deliver({ type: 'events', events }, 'events');

  h.deliver({ type: 'idle', text: 'chat A — idle', go: 'Open the busiest other working chat', looking: 'Finding…' }); tick();
  h.check('idle text shows when no live caption is up', cap.textContent === 'chat A — idle');
  h.check('standalone page never makes the caption clickable (no host)', !cap.classList.contains('go') && cap.getAttribute('role') === null);

  ev({ t: 'caption', text: 'Running: tests' }); tick();
  h.check('a live caption wins over the idle text', cap.textContent === 'Running: tests');
  h.deliver({ type: 'idle', text: 'chat A — working' }); tick();
  h.check('an idle update does not replace a live caption', cap.textContent === 'Running: tests');

  ev({ t: 'busy', id: 'c1', g: 'terminal' }, { t: 'end', id: 'c1', g: 'terminal' }); tick();
  h.check('end with no pending calls returns to the idle text', cap.textContent === 'chat A — working');

  ev({ t: 'busy', id: 'c2', g: 'terminal' }, { t: 'busy', id: 'c3', g: 'files' }, { t: 'caption', text: 'Reading x' }, { t: 'end', id: 'c2', g: 'terminal' }); tick();
  h.check('end while another call is still pending keeps the live caption', cap.textContent === 'Reading x');
  ev({ t: 'end', id: 'c3', g: 'files' }); tick();

  ev({ t: 'caption', text: 'Running: build' }); tick();
  h.deliver({ type: 'idle', text: 'chat A — waiting for you' }); tick();
  ev({ t: 'wait', g: 'think' }); tick();
  h.check('a wait event drops the stale live caption so the idle text shows', cap.textContent === 'chat A — waiting for you');

  // A question to the user (wait on the chat node) is mid-turn: a call still in flight keeps its live caption until it ends.
  ev({ t: 'busy', id: 'c4', g: 'agents' }, { t: 'caption', text: 'Agent: review' }); tick();
  ev({ t: 'wait', g: 'chat' }); tick();
  h.check('a question wait while a call is still pending keeps the live caption', cap.textContent === 'Agent: review');
  ev({ t: 'end', id: 'c4', g: 'agents' }); tick();
  h.check('and the idle text returns when that call ends', cap.textContent === 'chat A — waiting for you');
  // Regression: a tool_use whose tool_result never arrived left `pend` non-empty, so the end-of-turn wait kept "Running: tests" up forever.
  ev({ t: 'busy', id: 'c5', g: 'terminal' }, { t: 'caption', text: 'Running: tests' }); tick();
  ev({ t: 'wait', g: 'think' }); tick();
  h.check('end-of-turn wait drops a call that never got its result, so the idle caption returns', cap.textContent === 'chat A — waiting for you');
  ev({ t: 'end', id: 'c5', g: 'terminal' }); tick();
  h.check('a late result for the dropped call is harmless', cap.textContent === 'chat A — waiting for you');
  // Sub-agent work never registers a pending call (subEventsOf emits 'sub' only), so the end-of-turn wait has nothing of theirs to drop and a sub event neither blocks nor survives into the caption.
  ev({ t: 'sub', g: 'files' }, { t: 'caption', text: 'Reading x' }); tick();
  ev({ t: 'wait', g: 'think' }); tick();
  h.check('a sub-agent event leaves no pending call: the end-of-turn wait still settles to the idle caption', cap.textContent === 'chat A — waiting for you');
  // The core outline. Older host (no dot fields yet): the end-of-turn wait outlines the core, as before.
  const core = h.document.querySelector('.grp[data-g="think"]'), chatNode = h.document.querySelector('.grp[data-g="chat"]');
  const on = () => core.classList.contains('wait'), idleMsg = (x) => h.deliver({ type: 'idle', text: 'chat A \u2014 waiting for you', ...x }, 'idle');
  ev({ t: 'wait', g: 'think' }, { t: 'wait', g: 'chat' }); tick();
  h.check('older host: end-of-turn wait outlines the core and a question wait the chat node', on() && chatNode.classList.contains('wait'));
  idleMsg({}); tick();
  h.check('older host: an idle message without the dot fields leaves the outline alone', on());
  // The dot drives it from the first message that carries the fields, in the host real order: idle first, then the tail events.
  idleMsg({ waiting: false, kind: '' }); tick();
  h.check('idle waiting false clears the core outline and keeps the chat-node question outline', !on() && chatNode.classList.contains('wait'));
  ev({ t: 'wait', g: 'think' }); tick();
  h.check('after idle false, an end-of-turn wait does not outline the core (the dot did not say waiting)', !on());
  h.check('and the end-of-turn wait still settles the caption', cap.textContent === 'chat A \u2014 waiting for you');
  idleMsg({ waiting: true, kind: 'self' }); tick();
  h.check('idle waiting true outlines the core with one ripple', on() && core.classList.contains('rip'));
  core.classList.remove('rip'); idleMsg({ waiting: true, kind: 'self', go: 'x' }); tick();
  h.check('a repeated waiting true keeps the outline and does not ripple again', on() && !core.classList.contains('rip'));
  idleMsg({ waiting: false, kind: 'self' }); tick();
  h.check('waiting false clears the outline and the ripple', !on() && !core.classList.contains('rip'));
  idleMsg({ waiting: true, kind: 'self' }); tick();
  idleMsg({ kind: '' }); tick();
  h.check('a chat with no dot (waiting missing, kind present) reads as not waiting: no outline', !on());
  // A chat switch: reset, then idle (not waiting), then the old tail with its end-of-turn wait: still no outline.
  h.deliver({ type: 'reset' }); idleMsg({ waiting: false, kind: '' }); ev({ t: 'wait', g: 'think' }); tick();
  h.check('after a switch, reset then idle false then a tail wait leaves no core outline', !on());
  idleMsg({ text: 'chat A \u2014 waiting for you', waiting: true, kind: '' }); tick();
  h.check('the host-driven flag survives reset: the new chat dot still draws the outline', on());
  idleMsg({ waiting: false, kind: '' }); tick();
  // The host's real order in one poll: idle waiting true, then the tail events (a flash of the current chat, a user message). Neither may clear the
  // outline: only the dot may, and the deduped idle message is not re-sent.
  idleMsg({ waiting: true, kind: 'self' }); tick();
  ev({ t: 'flash', g: 'files', cur: true }); tick();
  h.check('a current-chat flash after idle waiting true leaves the core outline', on());
  ev({ t: 'wake' }); tick();
  h.check('a wake (user message) leaves the core outline when the dot drives it', on());
  idleMsg({ waiting: false, kind: 'self' }); tick();
  h.check('and waiting false clears it', !on());
  // Ripple timers: true, false, true within 2 s. The first ripple's timer must not cut the second one short.
  idleMsg({ waiting: true, kind: 'self' }); h.advance(1000);
  idleMsg({ waiting: false, kind: 'self' }); idleMsg({ waiting: true, kind: 'self' }); h.advance(1200);
  h.check('a second ripple started within 2 s is not cut short by the first timer', on() && core.classList.contains('rip'));
  h.advance(1000);
  h.check('the second ripple ends on its own after 2 s', on() && !core.classList.contains('rip'));
  idleMsg({ waiting: false, kind: 'self' }); tick();
  h.check('the standalone page keeps its open button hidden', h.els.get('capgo').hidden === true);

  ev({ t: 'caption', text: 'Running: lint' }); tick();
  h.deliver({ type: 'reset' }); tick();
  h.check('reset clears the caption at once', cap.textContent === '');
  ev({ t: 'end', id: 'none', g: 'terminal' }); tick();
  h.check('reset cleared the idle text too (an empty caption falls back to nothing)', cap.textContent === '');
  h.deliver({ type: 'idle', text: 'chat B — idle' }); tick();
  h.check('the new chat idle text shows after reset', cap.textContent === 'chat B — idle');

  // A malformed idle message (missing text) must not throw or print "undefined".
  h.deliver({ type: 'idle' }); tick();
  h.check('an idle message without text shows nothing, not "undefined"', cap.textContent === '');
  if (h.errors.length) { console.error('check activity_page FAILED (standalone)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1d. Chat colours: held states and the released center use the owning chat's colour, the same value as its list stripe. ----
{
  const h = withGroups(createHarness({ page: activityHtml(4000), name: 'activity_page_colors' }));
  h.start();
  const node = (g) => h.document.querySelector('.grp[data-g="' + g + '"]');
  // The stub's style ignores writes; record them per node so the colour each one ends up with can be read back.
  const styleOf = (g) => { const props = {}; node(g).style = { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } }; return props; };
  const core = styleOf('think'), term = styleOf('terminal'), files = styleOf('files'), chat = styleOf('chat');
  const [A, B] = CHAT_PALETTE; // real stripe colours, never retyped hex
  const ev = (...events) => h.deliver({ type: 'events', events }, 'events');
  ev({ t: 'busy', id: 'k1', g: 'terminal', col: A }, { t: 'flash', g: 'terminal', col: B, cur: false });
  h.check('the busy ring keeps its chat colour while another chat flashes the node', term['--own'] === A && term['--hl'] === B);
  ev({ t: 'wait', g: 'chat', col: A });
  h.check('a question outline takes the asking chat colour', chat['--own'] === A);
  h.deliver({ type: 'idle', text: 'x', kind: 'self', waiting: true, col: A }, 'idle');
  h.check('the dot-driven core outline takes the followed chat colour', core['--own'] === A);
  h.deliver({ type: 'idle', text: 'x', kind: 'self', waiting: true, col: B }, 'idle');
  h.check('and is repainted when the colour changes while it is up', core['--own'] === B);
  h.advance(5000);
  ev({ t: 'flash', g: 'think', col: A }); ev({ t: 'flash', g: 'files', col: B });
  h.check('a held center fades in its own colour, the flashed node in the other chat colour', core['--hl'] === A && files['--hl'] === B);
  if (h.errors.length) { console.error('check activity_page FAILED (chat colours)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1a. Older host (no dot fields): flash and wake still clear the core outline, as before the dot took it over. ----
{
  const h = withGroups(createHarness({ page: activityHtml(4000), name: 'activity_page_old_host' }));
  h.start();
  const core = h.document.querySelector('.grp[data-g="think"]');
  const ev = (...events) => h.deliver({ type: 'events', events }, 'events');
  ev({ t: 'wait', g: 'think' }); h.advance(600);
  h.check('older host: the end-of-turn wait outlines the core', core.classList.contains('wait'));
  ev({ t: 'flash', g: 'files', cur: true }); h.advance(600);
  h.check('older host: a current-chat flash clears the core outline', !core.classList.contains('wait'));
  ev({ t: 'wait', g: 'think' }); h.advance(600); ev({ t: 'wake' }); h.advance(600);
  h.check('older host: a wake clears the core outline', !core.classList.contains('wait'));
  if (h.errors.length) { console.error('check activity_page FAILED (older host)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1b. Section settings popover on the real sidebar page: gear opens it, inputs post to the host, 'prefs' sets them. ----
{
  const sidebar = require(path.join(OUT, 'webview.js')).html();
  const pw = ['acts', 'actm', 'actr0', 'actr1', 'actr2', 'actf0', 'actf1', 'actf2', 'actall', 'actbr']; // everything inside the popover wrapper
  const h = createHarness({ page: sidebar, name: 'activity_settings', popIds: pw });
  h.start();
  const el = (i) => h.els.get(i), last = () => h.posted[h.posted.length - 1];
  const prefs = (p) => h.deliver({ type: 'act', m: Object.assign({ type: 'prefs' }, p) }, 'act prefs');
  prefs({ refreshMs: 250, fadeMs: 8000, all: true });
  h.check('prefs check the matching radios and the All chats box', !el('actr0').checked && el('actr1').checked && !el('actr2').checked && el('actf0').checked && el('actall').checked === true);
  h.check('the group titles show the value in effect', el('actrv').textContent === ' · 250 ms' && el('actfv').textContent === ' · 8000 ms');
  prefs({ refreshMs: 500, fadeMs: 8000, all: false });
  h.check('a custom value checks no radio but is still shown, and all:false clears the box', [0, 1, 2].every((i) => !el('actr' + i).checked) && el('actrv').textContent === ' · 500 ms' && el('actall').checked === false);
  const before = h.posted.length;
  h.fire('acts', 'click');
  h.check('the gear opens the popover and reports it', el('actm').hidden === false && el('acts').getAttribute('aria-expanded') === 'true');
  h.check('the gear click does not collapse the section', !h.posted.slice(before).some((p) => p && p.type === 'actOpen'));
  el('actall').checked = true; h.fire('actall', 'change');
  h.check('the All chats checkbox posts its new state', JSON.stringify(last()) === JSON.stringify({ type: 'actSet', key: 'allChats', value: true }));
  el('actr2').checked = true; h.fire('actr2', 'change');
  h.check('a refresh radio posts its value', JSON.stringify(last()) === JSON.stringify({ type: 'actSet', key: 'refreshMs', value: 100 }));
  el('actf1').checked = true; h.fire('actf1', 'change');
  h.check('a fade radio posts its value', JSON.stringify(last()) === JSON.stringify({ type: 'actSet', key: 'fadeMs', value: 4000 }));
  const focused = el('acts').focused || 0;
  h.fire('actall', 'keydown', { key: 'Escape' });
  h.check('Escape closes the popover and returns focus to the gear', el('actm').hidden === true && el('acts').getAttribute('aria-expanded') === 'false' && (el('acts').focused || 0) > focused);
  h.fire('acts', 'click'); h.fire('actbr', 'click');
  h.check('Open in browser posts actBrowser and closes the popover', last() && last().type === 'actBrowser' && el('actm').hidden === true);
  if (h.errors.length) { console.error('check activity_page FAILED (settings popover)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1c. Account & Usage settings popover: the gear posts hideEmail, 'acctPrefs' sets the box and removes (or restores) the Email row. ----
{
  const sidebar = require(path.join(OUT, 'webview.js')).html();
  const h = createHarness({ page: sidebar, name: 'account_settings', popIds: ['accts', 'acctm', 'acthide', 'actss'] });
  h.start();
  const el = (i) => h.els.get(i), last = () => h.posted[h.posted.length - 1];
  const win = { io: 3, i: 1, o: 2, cw: 0, cr: 0 };
  h.deliver({ type: 'acct', account: { email: 'someone@example.test', name: 'Some One', org: 'Example Org', plan: 'max' }, usage: { h5: win, today: win, yest: win, d3: win, d5: win, d7: win, models: [] } }, 'acct data');
  h.check('the email shows while the setting is off (the default)', el('acb').innerHTML.includes('someone@example.test'));
  h.fire('accts', 'click');
  h.check('the account gear opens its popover', el('acctm').hidden === false && el('accts').getAttribute('aria-expanded') === 'true');
  el('acthide').checked = true; h.fire('acthide', 'change');
  h.check('the checkbox posts its new state', JSON.stringify(last()) === JSON.stringify({ type: 'acctSet', key: 'hideEmail', value: true }));
  h.deliver({ type: 'acctPrefs', hideEmail: true }, 'acct prefs');
  h.check('hiding removes the email but keeps the plan', !el('acb').innerHTML.includes('someone@example.test') && !el('acb').innerHTML.includes('>Email<') && el('acb').innerHTML.includes('max'));
  h.deliver({ type: 'acctPrefs', hideEmail: false }, 'acct prefs off');
  h.check('turning it off restores the email and clears the box', el('acb').innerHTML.includes('someone@example.test') && el('acthide').checked === false);
  // Screen-share mode: turn View details on first so name and organization would render if they were not hidden.
  h.fire('acb', 'click', { target: { classList: { contains: () => false }, closest: (q) => (q === '.vd' ? {} : null) } });
  h.check('with details on (screen-share off) email, name and organization render', ['someone@example.test', 'Some One', 'Example Org'].every((t) => el('acb').innerHTML.includes(t)));
  el('actss').checked = true; h.fire('actss', 'change');
  h.check('the screen-share checkbox posts its new state', JSON.stringify(last()) === JSON.stringify({ type: 'acctSet', key: 'screenShare', value: true }));
  h.deliver({ type: 'acctPrefs', hideEmail: false, screenShare: true }, 'acct prefs screen-share');
  h.check('screen-share hides email, name and organization but keeps the plan', ['someone@example.test', 'Some One', 'Example Org', '>Email<', '>Name<', '>Organization<'].every((t) => !el('acb').innerHTML.includes(t)) && el('acb').innerHTML.includes('max') && el('actss').checked === true);
  h.deliver({ type: 'acctPrefs', hideEmail: false, screenShare: false }, 'acct prefs screen-share off');
  h.check('turning screen-share off restores them and clears the box', el('acb').innerHTML.includes('Some One') && el('acb').innerHTML.includes('someone@example.test') && el('actss').checked === false);
  h.fire('acthide', 'keydown', { key: 'Escape' });
  h.check('Escape closes the account popover', el('acctm').hidden === true);
  if (h.errors.length) { console.error('check activity_page FAILED (account settings)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1c2b. Header popovers are mutually exclusive: opening one closes the others, and Escape acts only on the open one. ----
{
  // Each header popover calls makePop separately; before the page-wide registry in webviewPop.ts, opening the gear left the Session Manager menu open and Escape fired both.
  const sidebar = require(path.join(OUT, 'webview.js')).html();
  const h = createHarness({ page: sidebar, name: 'pop_exclusive', popIds: ['smm', 'smmm', 'acts', 'actm'] });
  h.start();
  const el = (i) => h.els.get(i);
  h.fire('smm', 'click');
  h.check('the Session Manager menu opens', el('smmm').hidden === false);
  h.fire('acts', 'click');
  h.check('opening the Activity gear closes the Session Manager menu and leaves only the gear popover open', el('smmm').hidden === true && el('smm').getAttribute('aria-expanded') === 'false' && el('actm').hidden === false && el('acts').getAttribute('aria-expanded') === 'true');
  const gearFocus = el('acts').focused || 0, smFocus = el('smm').focused || 0;
  h.fire('actm', 'keydown', { key: 'Escape' });
  h.check('Escape closes the open popover and focuses its own gear, not the other button', el('actm').hidden === true && (el('acts').focused || 0) > gearFocus && (el('smm').focused || 0) === smFocus);
  if (h.errors.length) { console.error('check activity_page FAILED (exclusive popovers)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1c2. The two header gears must stay the same size (they sit on sibling section headers); parse both CSS strings. ----
{
  const { ACCT_CSS } = require(path.join(OUT, 'webviewAcct.js'));
  const { ACT_CSS } = require(path.join(OUT, 'webviewActivity.js'));
  // Width and height declared in the rule that starts with the given selector at line start.
  const size = (css, sel) => { const m = css.match(new RegExp('^' + sel + '\\{[^}]*\\}', 'm')); const w = m && m[0].match(/[{;]width:([^;}]+)/), hh = m && m[0].match(/[{;]height:([^;}]+)/); return w && hh ? w[1] + 'x' + hh[1] : null; };
  const a = size(ACCT_CSS, '#accts'), b = size(ACT_CSS, '#acts');
  if (!a || !b || a !== b) { console.error('check activity_page FAILED (gear size): #accts=' + a + ' #acts=' + b); process.exit(1); }
}

// ---- 1c3. Session Manager menu on the real sidebar page: the button opens the popover without collapsing, the item posts smRegen. ----
{
  const sidebar = require(path.join(OUT, 'webview.js')).html();
  const h = createHarness({ page: sidebar, name: 'sm_menu', popIds: ['smm', 'smmm', 'smgen', 'smkw', 'smc-build', 'smc-export', 'smc-timeline', 'smc-tiny', 'smc-usage', 'smc-editor'] });
  h.start();
  const el = (i) => h.els.get(i), last = () => h.posted[h.posted.length - 1];
  const before = h.posted.length;
  h.fire('smm', 'click');
  h.check('the menu button opens the popover and reports it', el('smmm').hidden === false && el('smm').getAttribute('aria-expanded') === 'true');
  h.check('the menu button does not collapse the section', !h.posted.slice(before).some((p) => p && (p.type === 'secOpen' || p.type === 'actOpen')));
  const focused = el('smm').focused || 0;
  h.fire('smgen', 'keydown', { key: 'Escape' });
  h.check('Escape closes the menu and returns focus to the button', el('smmm').hidden === true && el('smm').getAttribute('aria-expanded') === 'false' && (el('smm').focused || 0) > focused);
  h.fire('smm', 'click'); h.fire('smgen', 'click');
  h.check('Generate session titles posts smRegen and closes the menu', last() && last().type === 'smRegen' && el('smmm').hidden === true);
  // Command items: every item closes the menu and posts only its key (never a command id).
  for (const it of require(path.join(OUT, 'webviewSm.js')).SM_CMD_ITEMS.filter(Boolean)) {
    h.fire('smm', 'click'); h.fire('smc-' + it.key, 'click');
    h.check('item ' + it.key + ' posts smCmd with only its key and closes the menu', JSON.stringify(last()) === JSON.stringify({ type: 'smCmd', key: it.key }) && el('smmm').hidden === true);
  }
  // Keep warm toggle: click posts the message and closes; the check only changes when the host replies with the state.
  h.fire('smm', 'click');
  h.check('Keep warm item starts unchecked', el('smkw').getAttribute('aria-checked') !== 'true');
  h.fire('smkw', 'click');
  h.check('Keep warm click posts smKeepWarm, closes the menu, and does not flip the check itself', last() && last().type === 'smKeepWarm' && el('smmm').hidden === true && el('smkw').getAttribute('aria-checked') !== 'true');
  h.deliver({ type: 'smPrefs', keepWarm: true }, 'sm prefs on');
  h.check('host reply checks the item', el('smkw').getAttribute('aria-checked') === 'true');
  h.deliver({ type: 'smPrefs', keepWarm: false }, 'sm prefs off');
  h.check('a later host reply (setting changed elsewhere) unchecks it', el('smkw').getAttribute('aria-checked') === 'false');
  h.fire('smh', 'click');
  h.check('the collapse button still toggles the section (posts secOpen)', h.posted.some((p) => p && p.type === 'secOpen' && p.name === 'sm'));
  if (h.errors.length) { console.error('check activity_page FAILED (session manager menu)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 1b. Background-task pills: a 'bg' event must really draw a pill. The harness DOM has no pill templates, so the pill row is given
// hand-made ones here; without them drawPills() skips every kind and a crash inside its loop would go unnoticed.
{
  const h = withGroups(createHarness({ page: activityHtml(4000), name: 'activity_page_pills' }));
  const bar = h.els.get('bg'), drawn = [];
  // A cloneable stand-in for one hidden pill template: its own dataset, count slot and timer slot.
  const template = () => ({ cloneNode: () => { const p = mkEl(''), b = mkEl(''), tm = mkEl(''); p.querySelector = (sel) => (sel === 'b' ? b : tm); p.remove = () => drawn.splice(drawn.indexOf(p), 1); p.b = b; p.tm = tm; return p; } });
  const templates = { shell: template(), agent: template() };
  bar.querySelector = (sel) => { if (sel === '.pill.live') { return drawn[0] || null; } const m = /data-k="(\w+)"/.exec(sel); return m ? templates[m[1]] : null; };
  bar.querySelectorAll = (sel) => (sel === '.pill.live' ? [...drawn] : []);
  bar.appendChild = (p) => drawn.push(p);
  h.document.querySelectorAll = (sel) => (sel === '.pill.live' ? [...drawn] : []); // tick() times the live pills
  h.start();
  const bg = (v) => h.deliver({ type: 'events', events: [Object.assign({ t: 'bg' }, v)] }, 'bg event');
  bg({ shell: 1, agent: 0, shellAt: h.clock.t - 5000 });
  h.check('a background shell task draws one visible pill', drawn.length === 1 && drawn[0].hidden === false && drawn[0].classList.contains('live') && !!drawn[0].title);
  h.check('the single-chat pill belongs to no chat key and shows its elapsed time', !!drawn[0] && drawn[0].dataset.ch === '' && drawn[0].tm.textContent !== '');
  bg({ ch: 'chat-b', shell: 0, agent: 2 });
  h.check('a second chat adds its own pill, with its chat key and count', drawn.length === 2 && drawn[1].dataset.ch === 'chat-b' && drawn[1].b.textContent === '2');
  bg({ shell: 0, agent: 0 }); bg({ ch: 'chat-b', shell: 0, agent: 0 });
  h.check('finished tasks remove their pills', drawn.length === 0);
  if (h.errors.length) { console.error('check activity_page FAILED (background-task pills)'); [...new Set(h.errors)].forEach((e) => console.error('  - ' + e)); process.exit(1); }
}

// ---- 2. Sidebar section (host reachable through vs): click-to-focus on the other-chats hint. ----
{
  const s = activitySection(4000);
  // The section script expects `root` (its shadow root) and `host`, and the list page's global `vs`; the stub document stands in for the root.
  // #bg is the pill row reset() redraws; captionHtml() is the real caption row (live text #cap plus the #capgo button).
  const page = '<div id="bg"></div>' + captionHtml() + '<script nonce="x">const vs = acquireVsCodeApi(); const root = document; const host = document.documentElement;\n' + pageStrings('activity') + s.script + '</script>';
  const h = withGroups(createHarness({ page, name: 'activity_section' }));
  h.start();
  const cap = h.els.get('cap'), btn = h.els.get('capgo');
  const tick = () => h.advance(600);
  const act = (m) => h.deliver({ type: 'act', m }, 'act ' + m.type);
  const events = (...evs) => h.deliver({ type: 'act', m: { type: 'events', events: evs } }, 'act events');
  const asks = () => h.posted.filter((p) => p && p.type === 'actFocusOther').length;
  const GO = IDLE_STRINGS.focusOther, IDLE = 'chat A — waiting for you · 2 other chats working';
  // Enabled = shown, not aria-disabled, and the caption text styled as clickable.
  const enabled = () => !btn.hidden && btn.getAttribute('aria-disabled') === 'false' && cap.classList.contains('go');

  h.check('the button starts hidden (the harness stub does not parse other markup attributes)', btn.hidden === true && captionHtml().includes('hidden aria-disabled="true"'));
  act({ type: 'idle', text: IDLE, go: GO, looking: IDLE_STRINGS.looking, kind: 'other' }); tick();
  h.check('with the other-chats hint the open button shows, enabled', enabled());
  h.check('the button carries the translated label as title and aria-label', btn.title === GO && btn.getAttribute('aria-label') === GO);
  h.check('the live region is not itself a button', cap.getAttribute('role') === null && cap.getAttribute('tabindex') === null);
  h.check('the open control is a native button (Enter / Space work without key handlers)', page.includes('<button type="button" id="capgo"'));
  h.check('the click wiring is listeners, not inline handlers', (btn._l.click || []).length === 1 && (cap._l.click || []).length === 1 && !/\son(click|keydown)=/.test(page));

  // Double click inside one paint window: the first click disables synchronously, so the second posts nothing.
  h.fire(btn, 'click'); h.fire(btn, 'click');
  h.check('a double click within the paint throttle posts once', asks() === 1);
  h.check('the click disables the button at once, before the paint', btn.getAttribute('aria-disabled') === 'true' && !cap.classList.contains('go'));
  tick();
  h.check('a click shows its outcome', cap.textContent === IDLE_STRINGS.looking);
  h.check('the button stays shown (disabled) while the click is in flight, so focus is kept', btn.hidden === false && btn.getAttribute('aria-disabled') === 'true');
  h.fire(cap, 'click'); tick();
  h.check('a click on the outcome text sends nothing', asks() === 1);

  act({ type: 'note', text: 'Opening chat B…' }); tick();
  h.check('the host outcome replaces the click text', cap.textContent === 'Opening chat B…' && !cap.classList.contains('bad'));
  // Live events must not wipe an active click outcome (wait, end of the last call, wake).
  events({ t: 'wait', g: 'think' }, { t: 'busy', id: 'z', g: 'files' }, { t: 'end', id: 'z', g: 'files' }, { t: 'wake' }); tick();
  h.check('wait / end / wake keep an active click outcome on screen', cap.textContent === 'Opening chat B…');
  h.advance(4100); tick();
  h.check('the outcome falls back to the enabled idle caption after 4 s', cap.textContent === IDLE && enabled());

  h.fire(cap, 'click'); tick();
  h.check('a click on the caption text works too while enabled', asks() === 2);
  h.advance(4100); tick();

  // A real live caption during an outcome replaces it, and the outcome's fallback timer must not wipe that caption later.
  h.fire(btn, 'click'); tick();
  events({ t: 'caption', text: 'Running: x' }); tick();
  h.advance(4100); tick();
  h.check('a live caption that replaced an outcome is not wiped by its timer', asks() === 3 && cap.textContent === 'Running: x');
  h.check('over a live caption the button is disabled', btn.getAttribute('aria-disabled') === 'true' && !cap.classList.contains('go'));
  h.fire(btn, 'click'); tick();
  h.check('a click over a live caption sends nothing', asks() === 3);
  events({ t: 'wait', g: 'think' }); tick();
  h.check('with no outcome showing, wait drops the live caption to the idle text', cap.textContent === IDLE && enabled());

  act({ type: 'note', text: 'Could not open chat B', err: true }); tick();
  h.check('a failed open is shown as an error', cap.textContent === 'Could not open chat B' && cap.classList.contains('bad'));
  h.advance(4100); tick();
  h.check('the error clears with the next caption', !cap.classList.contains('bad'));

  h.deliver({ type: 'events', events: [] }, 'unwrapped'); // a list-page message that is not 'act' must be ignored by the section

  // The caption naming the followed chat itself (self label, no other chats working): same button, same message to the host as the other-chats click.
  const SELF = IDLE_STRINGS.focusSelf, OPENING = IDLE_STRINGS.opening.replace('{0}', 'chat S');
  const lastKind = () => h.posted.filter((p) => p && p.type === 'actFocusOther').pop().kind;
  // The kind of the first click ('other') went to the host with it: the host opens what the label promised, not what the dots say by then.
  h.check('the other-chats click carries kind other', lastKind() === 'other');
  act({ type: 'reset' }); act({ type: 'idle', text: 'chat S — waiting for you', go: SELF, looking: OPENING, kind: 'self' }); tick();
  const before = asks();
  h.check('a caption naming the followed chat shows an enabled button with the self label', enabled() && btn.title === SELF && btn.getAttribute('aria-label') === SELF);
  h.fire(cap, 'click'); tick();
  h.check('clicking it posts the shared actFocusOther message once and shows "Opening <title>"', asks() === before + 1 && cap.textContent === OPENING && lastKind() === 'self');
  act({ type: 'reset' }); act({ type: 'idle', text: 'chat C — idle', go: '', looking: '' }); tick();
  h.check('without the hint (go empty) the idle caption is plain text and the button hidden', cap.textContent === 'chat C — idle' && !cap.classList.contains('go') && btn.hidden === true);
  act({ type: 'idle', text: 'chat C — idle · 1 other chat working', go: GO, looking: 'x' }); tick();
  act({ type: 'reset' }); tick();
  h.check('reset drops the button with the old chat', !cap.classList.contains('go') && btn.hidden === true && btn.getAttribute('aria-disabled') === 'true');
  h.report('idle vs live caption, end / wait / reset, click-to-focus button, double click, outcome kept over live events');
}
