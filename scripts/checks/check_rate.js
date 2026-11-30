// Fails the build when the rating prompt breaks: wording and addresses, threshold, deferral, dismissal, one toast at a time,
// failure isolation, and the wiring to a successful resume. Drives out/ratePrompt.js (no vscode), then out/ratePromptUi.js and
// out/resume.js over a stand-in vscode module.
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const { RATE_URLS, RATE_KEYS, RATE_STRINGS, RATE_SEEN_CAP, isPromptDue, createRatePrompt } = require(path.join(OUT, 'ratePrompt.js'));
// Every failed expectation is collected, so one run reports all of them.
const failures = [];
// Record `what` when the condition does not hold.
const check = (what, cond) => { if (!cond) { failures.push(what); } };
// Structural equality for the plain objects and arrays compared here.
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Let pending promise callbacks run, so an un-awaited use reaches its next step.
const tick = () => new Promise((r) => setImmediate(r));

// Placeholder filling as vscode.l10n.t does it for English.
const fill = (m, args) => m.replace(/\{(\w+)\}/g, (all, k) => (args && k in args ? args[k] : all));

// A chat id no other call has used, so that by default every use counts. Shared by all rigs: a reload must not repeat ids.
let ids = 0;
const nextId = () => 'chat-' + (++ids);

/** An in-memory globalState. */
const memento = (init = {}) => {
  const data = { ...init };
  return { data, get: (k) => data[k], update: async (k, v) => { data[k] = v; } };
};

/** A prompt over fakes: `answer` is what the next toast resolves to; `shown` and `opened` record what happened. */
function rig(state = memento(), over = {}) {
  const r = { state, shown: [], opened: [], copied: [], logs: [], answer: undefined };
  const record = createRatePrompt({
    state, canCount: () => true, tr: fill,
    show: async (message, ...buttons) => { r.shown.push({ message, buttons, at: state.data[RATE_KEYS.useCount] }); return r.answer; },
    open: async (url) => { r.opened.push(url); return true; },
    copy: async (text) => { r.copied.push(text); },
    log: (m) => r.logs.push(m),
    ...over,
  });
  // A use of a new chat unless the case names one.
  r.use = (id = nextId()) => record(id);
  // Run n uses one after the other, as separate resumes would.
  r.times = async (n) => { for (let i = 0; i < n; i++) { await r.use(); } };
  return r;
}

// All sections run in one async chain because the prompt is promise based.
(async () => {
  // 1. The addresses and the wording, exactly as ruled (bugs/proposal_ux_rate_prompt.md).
  const LISTING = 'https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer';
  const ISSUES = 'https://github.com/saropa/claude-chat-explorer/issues';
  const REVIEW = LISTING + '&ssr=false#review-details';
  const OVSX = 'https://open-vsx.org/extension/saropa/claude-chat-explorer/reviews';
  check('urls', eq(RATE_URLS, { listing: LISTING, marketplaceReview: REVIEW, openVsxReview: OVSX, issues: ISSUES }));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('listing url names the extension in package.json', RATE_URLS.listing.endsWith('=' + pkg.publisher + '.' + pkg.name));
  check('issues url is package.json bugs.url', RATE_URLS.issues === pkg.bugs.url);
  check('state keys', eq(RATE_KEYS, { dismissed: 'saropaChats.rate.dismissed', useCount: 'saropaChats.rate.useCount', deferred: 'saropaChats.rate.deferred', seen: 'saropaChats.rate.seen' }));
  const MESSAGE = 'Finding Saropa Chats helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts! If it could be more helpful, please raise an issue report. [View the store page](' + LISTING + ') · [Report an issue](' + ISSUES + ')';
  const BUTTONS = ['Rate on Marketplace', 'Rate on Open VSX', 'Not now', 'Don’t ask again'];
  const FAILED = 'The review page could not be opened.', COPY = 'Copy link', COPIED = 'Review link copied.';
  check('message has no literal address (translators cannot alter them)', !/https?:/.test(RATE_STRINGS.message));

  // 2. Threshold: base 2, plus 10 per deferral.
  // Each row is [use count, deferrals, expected]: the values on both sides of each boundary.
  for (const [n, d, due] of [[0, 0, false], [1, 0, false], [2, 0, true], [3, 0, true], [11, 1, false], [12, 1, true], [21, 2, false], [22, 2, true]]) {
    check(`isPromptDue(${n}, ${d}) is ${due}`, isPromptDue(n, d) === due);
  }

  // 3. First prompt on the 2nd use, with the exact text and button order.
  {
    const r = rig();
    check('building the prompt (activation) counts and shows nothing', eq(r.state.data, {}) && r.shown.length === 0);
    await r.use();
    check('no toast after the 1st use', r.shown.length === 0 && r.state.data[RATE_KEYS.useCount] === 1);
    await r.use();
    check('toast after the 2nd use', r.shown.length === 1);
    check('message text', r.shown[0] && r.shown[0].message === MESSAGE);
    check('button labels and order', r.shown[0] && eq(r.shown[0].buttons, BUTTONS));
  }

  // 4. "Not now" and closing the toast: back on the 10th following use, not before; each further deferral adds 10 more.
  // Both ways of putting it off must behave identically.
  for (const [label, answer] of [['Not now', 'Not now'], ['closed toast', undefined]]) {
    const r = rig();
    r.answer = answer;
    await r.times(2);
    await r.times(9);
    check(label + ': nothing for 9 following uses', r.shown.length === 1 && r.state.data[RATE_KEYS.deferred] === 1);
    await r.use();
    check(label + ': prompts on the 10th following use', r.shown.length === 2 && r.shown[1].at === 12);
    await r.times(10);
    check(label + ': third prompt 10 uses after the second', r.shown.length === 3 && r.shown[2].at === 22);
    check(label + ': not dismissed, nothing opened', r.state.data[RATE_KEYS.dismissed] === undefined && r.opened.length === 0);
  }

  // 4b. A toast left unanswered across window reloads keeps counting; the deferral winds the count back so the next prompt is
  // still exactly the 10th following use. A reload is a new instance over the same state whose old toast never resolved.
  {
    const state = memento();
    // A toast that is never answered, as when the window closes first.
    const unanswered = () => rig(state, { show: () => new Promise(() => {}) });
    // Start a use whose toast stays pending: it cannot be awaited.
    const abandon = async () => { void unanswered().use(); await tick(); };
    await unanswered().use();
    for (let i = 0; i < 5; i++) { await abandon(); }
    check('reload: unanswered toasts keep counting', state.data[RATE_KEYS.useCount] === 6 && state.data[RATE_KEYS.deferred] === undefined);
    const r = rig(state);
    r.answer = 'Not now';
    await r.use();
    check('reload: deferring winds the count back to the first threshold', state.data[RATE_KEYS.useCount] === 2 && state.data[RATE_KEYS.deferred] === 1);
    await r.times(9);
    check('reload: nothing for 9 following uses', r.shown.length === 1);
    await r.use();
    check('reload: prompts on the 10th following use', r.shown.length === 2 && r.shown[1].at === 12);

    // The same with an earlier deferral already stored.
    const late = memento({ [RATE_KEYS.useCount]: 17, [RATE_KEYS.deferred]: 1 });
    const s = rig(late);
    await s.use();
    check('reload, second deferral: count wound back to the previous threshold', late.data[RATE_KEYS.useCount] === 12 && late.data[RATE_KEYS.deferred] === 2);
    await s.times(10);
    check('reload, second deferral: next prompt is the 10th following use', s.shown.length === 2 && s.shown[1].at === 22);
  }

  // 4c. A stale toast in a second window must not wind back a later deferral recorded by another window.
  {
    const state = memento({ [RATE_KEYS.useCount]: 1 });
    let answer;
    const stale = rig(state, { show: () => new Promise((res) => { answer = res; }) });
    const pending = stale.use();
    await tick();
    // Stands in for the other window having been asked and deferred twice meanwhile.
    state.data[RATE_KEYS.useCount] = 15; state.data[RATE_KEYS.deferred] = 2;
    answer('Not now');
    await pending;
    check('stale window: newer deferral kept', state.data[RATE_KEYS.useCount] === 15 && state.data[RATE_KEYS.deferred] === 2);
  }

  // 4c2. Nor may it write anything once another window has dismissed the prompt for good.
  {
    const state = memento({ [RATE_KEYS.useCount]: 1 });
    let answer;
    const stale = rig(state, { show: () => new Promise((res) => { answer = res; }) });
    const pending = stale.use();
    await tick();
    state.data[RATE_KEYS.dismissed] = true;
    const before = JSON.stringify(state.data);
    answer('Not now');
    await pending;
    check('stale window after dismissal: nothing written', JSON.stringify(state.data) === before);
  }

  // 4d. Damaged stored counters read as 0.
  {
    const state = memento({ [RATE_KEYS.useCount]: '7', [RATE_KEYS.deferred]: null });
    const r = rig(state);
    await r.times(2);
    check('damaged counters are replaced by real counts', r.shown.length === 1 && r.shown[0].at === 2);
  }

  // 4e. A rate button whose page does not open leaves the address in the log; a successful open logs nothing.
  for (const [label, open, logged] of [
    ['open resolves false', async () => false, 1],
    ['open rejects', async () => { throw new Error('open'); }, 1],
    ['open succeeds', async () => true, 0],
  ]) {
    // Each button has its own address, so both are exercised.
    for (const [answer, url] of [['Rate on Marketplace', REVIEW], ['Rate on Open VSX', OVSX]]) {
      const r = rig(memento({ [RATE_KEYS.useCount]: 1 }), { open });
      r.answer = answer;
      await r.use();
      check(label + ' (' + answer + '): address logged only on failure', r.logs.length === logged && r.logs.every((m) => m.includes(url)));
      check(label + ' (' + answer + '): dismissed', r.state.data[RATE_KEYS.dismissed] === true);
      // The failure message follows the prompt only when the page did not open; left unanswered, nothing is copied.
      check(label + ' (' + answer + '): failure message only on failure', r.shown.length === 1 + logged && (!logged || (r.shown[1].message === FAILED && eq(r.shown[1].buttons, [COPY]))) && r.copied.length === 0);
    }
  }

  // 4f. "Copy link" puts the failed button's own address on the clipboard and confirms it; a broken clipboard or message stays inside.
  for (const [answer, url] of [['Rate on Marketplace', REVIEW], ['Rate on Open VSX', OVSX]]) {
    for (const [label, over] of [['copy', {}], ['clipboard rejects', { copy: async () => { throw new Error('clip'); } }]]) {
      const shown = [];
      // Answers in order: the prompt, then the failure message, then the confirmation (closed).
      const answers = [answer, COPY, undefined];
      const r = rig(memento({ [RATE_KEYS.useCount]: 1 }), { open: async () => false, show: async (m) => { shown.push(m); return answers.shift(); }, ...over });
      let rejected = false;
      await r.use().catch(() => { rejected = true; });
      check(label + ' (' + answer + '): does not reject', !rejected);
      if (label === 'copy') {
        check(label + ' (' + answer + '): address copied and confirmed', eq(r.copied, [url]) && eq(shown.slice(1), [FAILED, COPIED]));
      } else {
        check(label + ' (' + answer + '): no confirmation, failure logged', eq(shown.slice(1), [FAILED]) && r.logs.length === 2);
      }
    }
  }
  {
    // The failure message itself failing is logged like any other failure of the prompt.
    let n = 0;
    const r = rig(memento({ [RATE_KEYS.useCount]: 1 }), { open: async () => false, show: async () => { if (n++) { throw new Error('toast'); } return 'Rate on Marketplace'; } });
    let rejected = false;
    await r.use().catch(() => { rejected = true; });
    check('failure message rejects: contained', !rejected && r.logs.length === 2 && r.state.data[RATE_KEYS.dismissed] === true);
  }

  // 4g. Only distinct chats count.
  {
    const r = rig();
    await r.use('a'); await r.use('a'); await r.use('a');
    check('repeat of one chat counts once', r.shown.length === 0 && r.state.data[RATE_KEYS.useCount] === 1 && eq(r.state.data[RATE_KEYS.seen], ['a']));
    r.answer = 'Not now';
    await r.use('b');
    check('second distinct chat prompts', r.shown.length === 1);
    // Across a reload the ids come from storage.
    const s = rig(r.state);
    await s.use('a'); await s.use('b');
    for (let i = 0; i < 9; i++) { await s.use('d' + i); await s.use('d' + i); }
    check('deferral: repeats do not count toward the 10', s.shown.length === 0 && s.state.data[RATE_KEYS.useCount] === 11);
    await s.use('d9');
    check('deferral: prompts on the 10th new chat', s.shown.length === 1 && s.shown[0].at === 12);
  }
  {
    // Chats seen while a toast went unanswered stay remembered after the count is wound back.
    const state = memento();
    const hang = () => rig(state, { show: () => new Promise(() => {}) });
    await hang().use('a');
    for (const id of ['b', 'c']) { void hang().use(id); await tick(); }
    const r = rig(state);
    r.answer = 'Not now';
    await r.use('d');
    check('rewind keeps the remembered chats', state.data[RATE_KEYS.useCount] === 2 && eq(state.data[RATE_KEYS.seen], ['a', 'b', 'c', 'd']));
  }
  // A stored list of the wrong shape reads as empty, and stray entries are dropped.
  for (const [label, bad, kept] of [['string', 'a', []], ['object', { a: 1 }, []], ['number', 3, []], ['null', null, []], ['mixed array', ['x', 4, null, {}], ['x']]]) {
    const r = rig(memento({ [RATE_KEYS.seen]: bad }));
    await r.use('a');
    check('malformed seen (' + label + '): replaced by a clean list', eq(r.state.data[RATE_KEYS.seen], [...kept, 'a']) && r.state.data[RATE_KEYS.useCount] === 1 && r.logs.length === 0);
  }
  {
    // The list is bounded: the oldest id is dropped first.
    const full = Array.from({ length: RATE_SEEN_CAP }, (_, i) => 'old-' + i);
    const r = rig(memento({ [RATE_KEYS.seen]: full }));
    await r.use('new');
    const seen = r.state.data[RATE_KEYS.seen];
    check('seen is capped, oldest dropped', seen.length === RATE_SEEN_CAP && seen[0] === 'old-1' && seen[seen.length - 1] === 'new');
  }
  {
    // After a permanent answer nothing is written at all.
    let writes = 0;
    const r = rig({ get: (k) => (k === RATE_KEYS.dismissed ? true : undefined), update: async () => { writes++; } });
    await r.times(5);
    check('dismissed: no writes', writes === 0);
  }

  // 5. Either rate button and "Don’t ask again" end it for good, also for a new window or after a restart or update.
  // Each row is [button, address it must open]; the last one opens nothing.
  for (const [answer, url] of [['Rate on Marketplace', REVIEW], ['Rate on Open VSX', OVSX], ['Don’t ask again', undefined]]) {
    const r = rig();
    r.answer = answer;
    await r.times(2);
    check(answer + ': stored as dismissed', r.state.data[RATE_KEYS.dismissed] === true && r.state.data[RATE_KEYS.deferred] === undefined);
    check(answer + ': opens the right address', eq(r.opened, url ? [url] : []));
    await r.times(30);
    const after = rig(r.state);
    await after.times(30);
    check(answer + ': never asked or counted again', r.shown.length === 1 && after.shown.length === 0 && r.state.data[RATE_KEYS.useCount] === 2 && r.state.data[RATE_KEYS.seen].length === 2);
  }

  // 6. One toast at a time: uses while it is open (or in the same tick) neither stack a second toast nor count.
  {
    let answer;
    let shows = 0;
    const state = memento({ [RATE_KEYS.useCount]: 1 });
    const r = rig(state, { show: () => { shows++; return new Promise((res) => { answer = res; }); } });
    const first = r.use(), second = r.use();
    await tick();
    await r.use();
    await tick();
    check('only one toast while it is unanswered', shows === 1 && state.data[RATE_KEYS.useCount] === 2);
    await second;
    answer('Not now');
    await first;
    // The 10th of these opens the second toast, which must be answered before its use can finish.
    for (let i = 0; i < 10; i++) { const p = r.use(); await tick(); if (shows === 2) { answer('Not now'); } await p; }
    check('guard released after the answer', shows === 2 && state.data[RATE_KEYS.useCount] === 12);
  }

  // 7. Failures never reject, are logged, and leave the prompt usable.
  // Each row breaks one dependency.
  for (const [label, over] of [
    // Only the count reads as set: a truthy dismissed value would end the use before the write under test.
    ['state write rejects', { state: { get: (k) => (k === RATE_KEYS.useCount ? 1 : undefined), update: async () => { throw new Error('disk'); } } }],
    ['state read throws', { state: { get: () => { throw new Error('read'); }, update: async () => {} } }],
    ['toast throws', { show: () => { throw new Error('toast'); } }],
    ['toast rejects', { show: async () => { throw new Error('toast'); } }],
    ['browser open rejects', { show: async () => 'Rate on Marketplace', open: async () => { throw new Error('open'); } }],
    ['agent lookup throws', { canCount: () => { throw new Error('ext'); } }],
  ]) {
    const state = memento({ [RATE_KEYS.useCount]: 1 });
    const r = rig(state, over);
    let rejected = false;
    await r.use().catch(() => { rejected = true; });
    check(label + ': does not reject', !rejected);
    check(label + ': logged', r.logs.length === 1);
    // That row ends in a stored dismissal, so no second use can reach the guard; check the dismissal instead.
    if (label === 'browser open rejects') {
      check(label + ': still dismissed', state.data[RATE_KEYS.dismissed] === true);
    } else {
      await r.use();
      check(label + ': guard released after a failure', r.logs.length === 2);
    }
  }

  // 8. A use that cannot have succeeded is not counted.
  {
    const r = rig(memento(), { canCount: () => false });
    await r.times(5);
    check('canCount false: nothing counted or shown', eq(r.state.data, {}) && r.shown.length === 0);
  }

  // 9. The VS Code wiring, over a stand-in vscode module.
  const host = { agent: true, command: true, uri: true, toasts: [], opened: [], copied: [], l10n: 0, answer: 'Rate on Open VSX' };
  // Only the members the wiring and openChat touch.
  const vscode = {
    // Both call forms of vscode.l10n.t: one array or object of values, or the values as separate arguments (openChat passes the id).
    l10n: { t: (m, ...a) => { host.l10n++; return fill(m, a.length === 1 && typeof a[0] === 'object' ? a[0] : a); } },
    extensions: { getExtension: (id) => (host.agent && id === 'anthropic.claude-code' ? {} : undefined) },
    window: { showInformationMessage: async (message, ...buttons) => { host.toasts.push({ message, buttons }); return host.answer; }, showErrorMessage: async () => undefined },
    env: { uriScheme: 'vscode', openExternal: async (u) => { host.opened.push(String(u)); return host.uri; }, clipboard: { writeText: async (t) => { host.copied.push(t); } } },
    Uri: { parse: (s) => ({ toString: () => s }) },
    commands: { executeCommand: async () => { if (!host.command) { throw new Error('no command'); } } },
  };
  // Answer require('vscode') with the stand-in and leave every other module alone; restored after section 9.
  const load = Module._load;
  Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
  const { createRatePromptHook } = require(path.join(OUT, 'ratePromptUi.js'));
  const { openChat } = require(path.join(OUT, 'resume.js'));
  // The real hook, from creation (activation) through a rate button.
  {
    const state = memento();
    const hook = createRatePromptHook({ globalState: state }, () => {});
    await tick();
    check('wiring: creating the hook does nothing', eq(state.data, {}) && host.toasts.length === 0);
    host.agent = false;
    hook('a'); await tick(); hook('b'); await tick();
    check('wiring: no agent extension, no count', eq(state.data, {}) && host.toasts.length === 0);
    host.agent = true;
    check('wiring: the hook returns nothing to wait for', hook('a') === undefined);
    await tick(); hook('a'); await tick();
    check('wiring: the id reaches the counter', eq(state.data[RATE_KEYS.seen], ['a']) && host.toasts.length === 0);
    hook('b'); await tick();
    check('wiring: toast on the 2nd use, localized message and four labels', host.toasts.length === 1 && host.toasts[0].message === MESSAGE && eq(host.toasts[0].buttons, BUTTONS) && host.l10n === 5);
    check('wiring: rate button opens its review page', eq(host.opened, [OVSX]) && state.data[RATE_KEYS.dismissed] === true);
  }
  // The real clipboard wiring, reached when the browser does not open.
  {
    const hook = createRatePromptHook({ globalState: memento({ [RATE_KEYS.useCount]: 1 }) }, () => {});
    const shown = vscode.window.showInformationMessage;
    const answers = ['Rate on Marketplace', COPY, undefined];
    vscode.window.showInformationMessage = async () => answers.shift();
    host.uri = false;
    hook('a'); await tick(); await tick();
    check('wiring: Copy link writes the review address to the clipboard', eq(host.copied, [REVIEW]) && answers.length === 0);
    vscode.window.showInformationMessage = shown;
    host.uri = true;
  }
  // openChat's result is what decides whether a resume counts.
  // A well-formed session id, as openChat rejects anything else.
  const id = '0123abcd-0123-4abc-8def-0123456789ab';
  const quiet = () => {};
  check('openChat: rejected id is false', (await openChat('../x', quiet)) === false);
  check('openChat: command succeeds is true', (await openChat(id, quiet)) === true);
  host.command = false; host.uri = false; host.opened = [];
  check('openChat: command and URI both fail is false', (await openChat(id, quiet)) === false);
  check('openChat: URI fallback targets the agent extension', eq(host.opened, ['vscode://anthropic.claude-code/open?session=' + id]));
  Module._load = load;

  // 10. Source: only a successful tryResume reports a use, and no other code opens a chat around it.
  // Source text of a file in src/.
  const src = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
  const ext = src('extension.ts');
  check('tryResume reports only a successful open', /const opened = await openChat\(id, log\);[^}]*if \(opened\) \{ this\.resumedHook\?\.\(id\); \}\s*return opened;/.test(ext));
  check('the hook is called from one place', (ext.match(/resumedHook\?\.\(/g) || []).length === 1);
  check('activate wires the hook', ext.includes('provider.resumedHook = createRatePromptHook(ctx, log);'));
  // One entry per openChat( call outside its own file.
  const callers = fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.ts') && f !== 'resume.ts').flatMap((f) => (src(f).match(/\bopenChat\(/g) || []).map(() => f));
  check('openChat is called only by tryResume (found: ' + callers.join(',') + ')', eq(callers, ['extension.ts']));
  check('ratePrompt.ts has no vscode import', !/from\s+['"]vscode['"]|require\(['"]vscode['"]\)/.test(src('ratePrompt.ts')));

  // A non-zero exit is what fails the prepublish chain.
  if (failures.length) { console.error('check_rate FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
  console.log('check_rate ok');
// A crash inside the checks must fail the build too, not surface as an unhandled rejection.
})().catch((e) => { console.error('check_rate crashed:', e); process.exit(1); });
