// Fails the build when the panel script throws (ReferenceError, TypeError) on realistic messages.
// Builds the real page with out/webview.js html(), runs its script in node vm with a stub DOM, and feeds
// rows with live state, an expand reply with related chats, git payloads, search results and archived rows.
// Any exception, window.onerror or console.error from the script (including a section's "could not show" fallback) is a failure.
const path = require('path');
const { createHarness } = require('./webview_harness');

const OUT = process.env.CCS_OUT || path.join(__dirname, '..', '..', 'out');
const page = require(path.join(OUT, 'webview.js')).html();
const H = createHarness({ page, name: 'panel', width: 400 });
const { errors, fail, els, mkEl, document, window, posted, run, fire, deliver } = H;
if (H.syntaxFailed) { H.report(); }

// 3. Run the script, then drive it.
H.start();
// patch() diffs real DOM nodes, which the stub cannot hold: keep the real call (it must not throw) and record the html it was given.
run("{const real=patch;patch=function(el,h){el.innerHTML=h;return real(el,h);};}", 'wrap patch');
const asyncChecks = [];
if (!errors.length) drive();
if (!errors.length) touchChecks((name, ok) => { if (!ok) { fail(name); } });
Promise.all(asyncChecks).then(report);

function drive() {
  const NOW = Date.now(), H = 3600e3;
  const id = (n) => '00000000-0000-4000-8000-00000000000' + n;
  const row = (n, o) => Object.assign({
    file: '/x/' + id(n) + '.jsonl', id: id(n), title: 'Session ' + n, hits: 0, last: NOW - n * H, snippet: '', ranges: [], score: 0, project: 'proj',
    msgs: 120, first: NOW - (n + 30) * H, edited: 4, size: 123456, cost: 12.5, add: 280, rem: 64, models: ['sonnet', 'opus'], commits: 2,
    ctx: { pct: 61, tokens: 619392, window: 1000000, model: 'sonnet-5-5', comp: 9, pend: false, approx: false },
  }, o || {});
  const rows = [row(1), row(2), row(3, { cost: undefined, add: undefined, rem: undefined, models: undefined, ctx: undefined })];
  const hit = (n) => row(n, { hits: 3, mc: 2, snippet: 'the match here', ranges: [[4, 9]], score: 9, snipAt: NOW - H, snipSub: 'Explore' });
  const git = {
    state: 'ok', ahead: 4, behind: 1, staged: 0, modified: 2, untracked: 1, fileTotal: 3, commits: [{ sha: 'abc1234', subject: 'fix the thing' }],
    files: [{ s: 'M', p: 'a/b.dart' }, { s: 'A', p: 'c.dart' }, { s: '?', p: 'd.md' }],
    worktrees: [{ path: '/r', branch: 'main', detached: false, main: true, missing: false, here: true }, { path: '/r-wt', branch: 'fix/x', detached: false, main: false, missing: false, here: false }],
    prs: [{ number: 7, title: 'A PR', draft: false, review: 'approved', url: 'u' }], top: '/r', branch: 'main', detached: false, upstream: 'origin/main', gone: false, prPending: false,
  };
  const expandReply = (n, o) => Object.assign({
    type: 'expanded', id: id(n), offset: 0, lite: false, items: [], total: 0, files: [], commands: [],
    git: { prs: [{ number: 7, repository: 'o/r' }], commits: [{ sha: '3028413a61aa', branch: 'main' }], moreCommits: 2 },
  }, o || {});
  const item = { i: 0, role: 'user', t: NOW - H, text: 'a message', ranges: [[0, 1]], sub: '', n: 1 };
  const step = (what, fn) => { try { fn(); } catch (e) { fail(what, e); } };
  const check = (what, cond) => { if (!cond) fail(what, 'expected output missing'); };
  const list = els.get('list');

  step('restore', () => deliver({ type: 'restore', max: 500, state: { query: '', results: [], searched: '', subs: true, when: 'any', sort: 'time' }, history: [], archOpen: false, advOpen: false }));
  step('meta', () => deliver({ type: 'meta', pins: [id(2)], tags: { [id(1)]: ['alpha'] }, all: ['alpha'], pinned: [rows[1]], arch: [id(3)] }));
  step('dots', () => deliver({ type: 'dots', map: { [id(1)]: { s: 'unread' }, [id(2)]: { s: 'live' } } }));
  step('sessions', () => deliver({ type: 'sessions', sn: 0, rows, total: 3, arch: [row(4), row(5)], archTotal: 2, max: 500 }));
  ctxPopChecks(id(2), check, step);
  step('archived open', () => { run('archOpen=true;rerender();', 'archived open'); });
  step('open card', () => { run('openCard(' + JSON.stringify(id(1)) + ');rerender();', 'open card'); });
  check('card shows Loading before reply', /Loading\.\.\./.test(list.innerHTML));
  // Item 1: the five card sections are collapsed and lazy.
  const secOf = (k) => { const m = new RegExp('<section class="x' + k + '">[\\s\\S]*?</section>').exec(list.innerHTML); return m ? m[0] : ''; };
  const asked = (type, part, n) => posted.filter((p) => p.type === type && p.id === id(n) && (!part || p.part === part)).length;
  const parts = ['git', 'unc', 'unp', 'wt', 'rel'];
  check('five lazy sections present and collapsed', parts.every((k) => new RegExp('data-sec="' + k + ':' + id(1) + '" role="button" tabindex="0" aria-expanded="false"').test(list.innerHTML)));
  check('no section request before it is opened', asked('gitLive', '', 1) === 0 && asked('related', '', 1) === 0);
  check('card open sends the expand request', posted.some((p) => p.type === 'expand' && p.id === id(1)));
  check('no pill before loading', parts.every((k) => !/class="pill"/.test(secOf(k))));
  // Item: counts load by themselves when a card expands, bodies stay lazy.
  const countPosts = () => posted.filter((p) => p.type === 'counts');
  const rq1 = (countPosts().find((p) => p.id === id(1)) || {}).rq;
  check('counts requested once on expand, only for the expanded card', countPosts().length === 1 && countPosts()[0].id === id(1) && typeof rq1 === 'number');
  check('every section shows a reserved ... placeholder pill', parts.every((k) => /class="pill w"[^>]*>\u2026</.test(secOf(k))));
  check('placeholder is not announced as a count', parts.every((k) => !/aria-label="[^"]*, \u2026/.test(secOf(k))));
  const fake = {};
  const hdr = (k) => (fake[k] = { dataset: { sec: k + ':' + id(1) }, ins: [], gone: 0, labels: [], querySelector(s) { return s === '.pill' ? { remove() { fake[k].gone++; } } : { textContent: 'Sec' }; }, insertAdjacentHTML(w, h) { this.ins.push(h); }, setAttribute(n, v) { this.labels.push(v); } });
  document.querySelectorAll = (sel) => (/data-sec/.test(sel) ? parts.map(hdr) : []);
  run('globalThis.RRN=0;{const r=rerender;rerender=function(){RRN++;return r();};}', 'count rerenders');
  const cnt = (o) => deliver(Object.assign({ type: 'counts', id: id(1), rq: rq1 }, o));
  step('count rel 3', () => cnt({ part: 'rel', n: 3 }));
  check('Related pill filled in place with 3', fake.rel.ins.length === 1 && fake.rel.gone === 1 && /class="pill"[^>]*>3</.test(fake.rel.ins[0]) && /Sec, 3/.test(fake.rel.labels[0]));
  step('count unc 0', () => cnt({ part: 'unc', n: 0 }));
  check('zero count gets the dimmed class', /class="pill z"[^>]*>0</.test(fake.unc.ins[0]));
  step('count unp null', () => cnt({ part: 'unp', n: null }));
  check('failed count shows no pill', fake.unp.ins.length === 1 && fake.unp.ins[0] === '');
  step('count wt 2', () => cnt({ part: 'wt', n: 2 }));
  step('stale counts ignored', () => { deliver({ type: 'counts', id: id(1), rq: rq1 - 1, part: 'git', n: 9 }); deliver({ type: 'counts', id: id(2), rq: rq1, part: 'git', n: 9 }); });
  check('stale or not-expanded counts change nothing', !fake.git || fake.git.ins.length === 0);
  check('pills fill without redrawing the card', run('RRN', 'rr') === 0);
  step('count git 1', () => cnt({ part: 'git', n: 1 }));
  document.querySelectorAll = () => [];
  check('Git pill filled', /class="pill"[^>]*>1</.test(fake.git.ins[0]));
  step('rerender keeps counts', () => run('rerender();', 'rerender'));
  check('counts survive a redraw (0 dimmed, 3 shown, failed has none)', /class="pill z"[^>]*>0</.test(secOf('unc')) && /class="pill"[^>]*>3</.test(secOf('rel')) && !/class="pill/.test(secOf('unp')));
  step('expanded for lazy test', () => deliver(expandReply(1)));
  step('open Uncommitted', () => run("toggleSec('unc:' + " + JSON.stringify(id(1)) + ');', 'toggle unc'));
  check('Uncommitted request sent once on open', asked('gitLive', 'unc', 1) === 1 && asked('gitLive', 'git', 1) === 0);
  check('Uncommitted shows Loading, no pill', /Loading/.test(secOf('unc')) && !/class="pill"/.test(secOf('unc')));
  step('unc reply', () => deliver({ type: 'gitLive', id: id(1), part: 'unc', data: git }));
  check('Uncommitted pill and files after reply', /class="pill"[^>]*>3</.test(secOf('unc')) && /d\.md/.test(secOf('unc')));
  step('close and reopen Uncommitted', () => { run("toggleSec('unc:' + " + JSON.stringify(id(1)) + ');', 'close unc'); run("toggleSec('unc:' + " + JSON.stringify(id(1)) + ');', 'reopen unc'); });
  check('reopening does not ask again', asked('gitLive', 'unc', 1) === 1);
  step('open Git', () => run("toggleSec('git:' + " + JSON.stringify(id(1)) + ');', 'toggle git'));
  step('git partial', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: Object.assign({}, git, { prPending: true, prs: [] }) }));
  check('Git shows PR lookup in progress', /Looking up pull requests/.test(secOf('git')));
  step('git final', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: git }));
  check('Git pill and PR rendered', /class="pill"[^>]*>5</.test(secOf('git')) && /#7 A PR/.test(secOf('git')));
  // Created work: badge with the time, the created list with state, receipt tooltip, PR pill, a collapsed Mentions only row, never a blank branch area.
  const mk = (n, state) => ({ kind: 'wt', name: 'proj-wt-' + n, branch: 'feat/' + n, state, at: '2026-10-11 01:04', pr: n === 'a' ? { number: 42, title: 'Alive work', draft: false, review: 'APPROVED' } : undefined, tip: 'Created by a tool call at 2026-10-11 01:04\nCommand: git worktree add ../proj-wt-' + n + '\ntool_use: toolu_' + n + '\nTranscript: p/s/subagents/agent-1.jsonl line 12' });
  const work = { badge: 'created branch feat/a at 2026-10-11 01:04', folder: '/r/proj-wt-a', branch: 'feat/a', how: 'created', created: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((n, i) => mk(n, i === 0 ? 'exists' : 'removed')), createdTotal: 20, createdGone: 19, worked: [{ name: 'proj-wt-w', branch: 'feat/w', how: 'cwd', state: 'removed' }], mentions: [{ name: 'feat/zzz', note: 'the session only mentions "feat/zzz"' }], mentionsTotal: 3 };
  step('git with created work', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: Object.assign({}, git, { work }) }));
  const gs = () => secOf('git');
  check('created badge shows "created branch X at <time>" with the receipt in its tooltip', /created branch feat\/a at 2026-10-11 01:04/.test(gs()) && /tool_use: toolu_a/.test(gs()) && /agent-1\.jsonl line 12/.test(gs()) && /git worktree add \.\.\/proj-wt-a/.test(gs()));
  check('created list shows state and PR, the removed ones as "created, now removed", and only the newest rows with a +N more toggle', /created 2026-10-11 01:04/.test(gs()) && /created, now removed 2026-10-11 01:04/.test(gs()) && /#42/.test(gs()) && /\+14 more created/.test(gs()) && !/proj-wt-g/.test(gs().replace(/data-tip="[^"]*"/g, '')) && /Made here \(20\)/.test(gs()));
  check('the worktree the card reads is called out as created by this session, and the used (not created) worktree is listed', /created by this session/.test(gs()) && /feat\/w[\s\S]*ran in[\s\S]*now removed/.test(gs()));
  check('Mentions only is collapsed by default: a count and no names', /Mentions only \(3\)/.test(gs()) && !/feat\/zzz <span/.test(gs()));
  step('expand mentions and created', () => run("wx.add('wm:' + " + JSON.stringify(id(1)) + ");wx.add('wc:' + " + JSON.stringify(id(1)) + ');rerender();', 'wmore'));
  check('opening Mentions only lists the names with why, and opening +N more lists every created row sent', /feat\/zzz <span/.test(gs()) && /the session only mentions/.test(gs()) && /Hide/.test(gs()) && /feat\/h <span/.test(gs()));
  step('git unreachable with created work', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: { state: 'none', reason: 'The working folder no longer exists', work } }));
  check('a session that created something never shows a blank branch area, even when its folder is gone', /no longer exists/.test(gs()) && /created branch feat\/a at/.test(gs()));
  step('git restored', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: git }));
  step('open Unpushed and Worktrees', () => { run("toggleSec('unp:' + " + JSON.stringify(id(1)) + ');', 'unp'); run("toggleSec('wt:' + " + JSON.stringify(id(1)) + ');', 'wt'); });
  check('Unpushed and Worktrees requests', asked('gitLive', 'unp', 1) === 1 && asked('gitLive', 'wt', 1) === 1);
  step('unp wt replies', () => { deliver({ type: 'gitLive', id: id(1), part: 'unp', data: git }); deliver({ type: 'gitLive', id: id(1), part: 'wt', data: git }); });
  check('Unpushed lists commits', /abc1234/.test(secOf('unp')) && /class="pill"[^>]*>4</.test(secOf('unp')));
  check('Worktrees lists both', /r-wt/.test(secOf('wt')) && /class="pill"[^>]*>2</.test(secOf('wt')));
  step('wt list marks created and removed', () => deliver({ type: 'gitLive', id: id(1), part: 'wt', data: Object.assign({}, git, { worktrees: [{ path: '/r/proj-wt-a', branch: 'feat/a', detached: false, main: false, missing: false, here: true, created: true }, { path: '/r/proj-wt-b', branch: 'feat/b', detached: false, main: false, missing: true, here: true, created: true, removed: true }] }) }));
  check('Worktrees section: created by this session, and created, now removed', /created by this session/.test(secOf('wt')) && /created, now removed/.test(secOf('wt')));
  check('Related not asked until opened', asked('related', '', 1) === 0);
  step('open Related', () => run("toggleSec('rel:' + " + JSON.stringify(id(1)) + ');', 'rel'));
  check('Related request sent on open', asked('related', '', 1) === 1);
  step('related reply', () => deliver({ type: 'related', id: id(1), related: [{ id: id(8), title: 'Related one', shared: 13, last: NOW - 5 * H, score: 33 }, { id: id(9), title: 'Related two', shared: 1, last: NOW - 50 * H, score: 3 }] }));
  check('Related sessions rendered with pill', /Related one/.test(list.innerHTML) && /class="pill"[^>]*>2</.test(secOf('rel')));
  step('related failed', () => { run("lz['rel:' + " + JSON.stringify(id(1)) + "]={s:'loading'};", 'rel reset'); deliver({ type: 'relatedFailed', id: id(1), reason: 'Could not load related sessions' }); });
  check('failed Related shows Retry', /data-a="lretry"/.test(secOf('rel')));
  step('unc timeout', () => deliver({ type: 'gitLive', id: id(1), part: 'unc', data: { state: 'timeout', reason: 'Git info timed out' } }));
  check('timed-out section shows Retry', /data-a="lretry"/.test(secOf('unc')));
  check('Lines cell rendered', /<dt>Lines<\/dt>/.test(list.innerHTML));
  step('expanded no git', () => deliver(expandReply(1, { git: null })));
  step('expanded with items', () => deliver(expandReply(1, { items: [item], total: 1, files: [{ path: '/a/b.ts', edited: true }, { path: '/a/c.ts', edited: false }], commands: ['ls -la'] })));
  step('expand failed', () => deliver({ type: 'expandFailed', id: id(1), lite: false, reason: 'Could not load details' }));
  check('failed card shows Retry', /data-a="xretry"/.test(list.innerHTML));
  step('git error', () => deliver({ type: 'gitLive', id: id(1), part: 'git', data: { state: 'error', reason: 'x' } }));
  step('second card opened', () => { run('openCard(' + JSON.stringify(id(3)) + ');rerender();', 'open card 2'); deliver(expandReply(3)); });
  check('second expanded card asks once; collapsed rows never ask', countPosts().length === 2 && countPosts()[1].id === id(3) && !countPosts().some((p) => p.id === id(2)));
  step('live dots', () => deliver({ type: 'dots', map: { [id(1)]: { s: 'live' }, [id(3)]: { s: 'unread' } } }));
  step('index progress', () => { deliver({ type: 'indexing', done: 1, total: 5, subs: 0, first: false }); deliver({ type: 'indexed' }); });
  step('history', () => deliver({ type: 'history', history: [{ query: 'a', cs: false, ww: false, any: false, re: false, all: false, subs: true, when: 'any', last: 0 }] }));
  // Search with a query: start, batch, done, then expand on a result, then error and short.
  step('set query', () => { els.get('q').value = 'match'; run('qSync();', 'qSync'); });
  step('search start', () => deliver({ type: 'start', sn: 0 }));
  step('search batch', () => deliver({ type: 'batch', sn: 0, results: [hit(1), hit(2)], done: 1, total: 4, totals: { chats: 2, matches: 6, max: 500 } }));
  step('search done', () => deliver({ type: 'done', sn: 0, results: [hit(1), hit(2), hit(3)], searched: 'match', totals: { chats: 3, matches: 9, max: 500 } }));
  step('expand under query', () => { run('openCard(' + JSON.stringify(id(2)) + ');rerender();', 'open card q'); deliver(expandReply(2, { items: [item, Object.assign({}, item, { i: 1 })], total: 2 })); });
  step('lite expand', () => deliver(expandReply(2, { lite: true, related: undefined, git: undefined, files: undefined, commands: undefined })));
  step('search done empty', () => deliver({ type: 'done', sn: 0, results: [], searched: 'zzz' }));
  // No-match state: a one-line notice without the search term, and a caption only when session rows follow it.
  step('no-match with rows', () => run("sessOn=true;lastQ='zzqterm';hasResults=false;lastRs=[];busy=false;sess={rows:[" + JSON.stringify(row(1)) + "],total:1,arch:[],archTotal:0};render([],'No matches');", 'no-match rows'));
  check('no-match notice is one short line without the search term', list.innerHTML.includes('<div class="nm">No matches</div>') && !list.innerHTML.includes('zzqterm'));
  check('rows under the no-match notice are captioned', list.innerHTML.indexOf('class="nm"') < list.innerHTML.indexOf('class="nmh"') && list.innerHTML.indexOf('class="nmh"') < list.innerHTML.indexOf('data-id="' + id(1) + '"'));
  step('no-match without rows', () => run("sess={rows:[],total:0,arch:[],archTotal:0};render([],'No matches');", 'no-match bare'));
  check('no caption when no rows follow the notice', list.innerHTML.includes('class="nm"') && !list.innerHTML.includes('class="nmh"'));
  // Screen reader announcement: a live region that is part of the static page (one built by the list repaint is not announced reliably), written only when the no-match state starts or ends.
  const live = els.get('nmlive') || mkEl('nmlive'), said = [];
  check('a persistent, visually hidden live region for the no-match notice is in the page', /<div id="nmlive" role="status" aria-live="polite" aria-atomic="true"><\/div>/.test(page) && /#status\.vh,#nmlive\{position:absolute;width:1px;height:1px;/.test(page));
  // go() below advances the request number; it is put back afterwards because later steps post replies for the earlier one.
  const sn0 = run('sn', 'sn');
  step('leave the no-match state', () => run("lastQ='';render([],'');", 'leave no-match'));
  // Record every write: a repeated write of the same text would be spoken again, so the final text alone proves nothing.
  let liveText = '';
  Object.defineProperty(live, 'textContent', { configurable: true, get: () => liveText, set: (v) => { liveText = String(v); said.push(liveText); } });
  const search = (term, results) => { els.get('q').value = term; run('go();', 'go ' + term); deliver({ type: 'done', sn: run('sn', 'sn'), results, searched: results.length ? '' : 'No matches' }); };
  step('search without matches', () => search('zzq', []));
  check('no match is announced once', said.join('|') === 'No matches');
  step('repaints in the no-match state', () => { run('rerender();rerender();', 'repaint'); deliver({ type: 'sessions', sn: run('sn', 'sn'), rows: [row(1)], total: 1, arch: [], archTotal: 0, max: 500 }); deliver({ type: 'dots', map: {} }); });
  step('typing on, still no matches', () => { els.get('q').value = 'zzqq'; fire('q', 'input'); run('rerender();', 'stale repaint'); run('go();', 'go again'); run('rerender();', 'busy repaint'); deliver({ type: 'done', sn: run('sn', 'sn'), results: [], searched: 'No matches' }); });
  check('repaints and further typing without matches do not announce again', said.join('|') === 'No matches');
  step('search with matches', () => search('match', [hit(1)]));
  check('the live region is emptied when matches arrive', said.join('|') === 'No matches|');
  step('no matches again', () => search('zzq', []));
  check('a new no-match state is announced again', said.join('|') === 'No matches||No matches');
  step('clear the no-match query', () => { els.get('q').value = ''; run('go();', 'go empty'); });
  check('clearing the search empties the live region', said.join('|') === 'No matches||No matches|');
  // Failed search: same notice, caption and live region as no match. The host posts a status code in `searched`.
  const answer = (searched) => deliver({ type: 'results', sn: run('sn', 'sn'), results: [], searched });
  const fails = (term, code) => { els.get('q').value = term; run('go();', 'go ' + term); answer(code); };
  const SLOW = 'Search timed out: simplify the pattern';
  said.length = 0;
  step('failed search', () => fails('zzf', 'Search failed'));
  check('a failed search shows the failure notice before any session row arrives', list.innerHTML === '<div class="nm">Search failed</div>');
  step('sessions under the failure', () => deliver({ type: 'sessions', sn: run('sn', 'sn'), rows: [row(1)], total: 1, arch: [], archTotal: 0, max: 500 }));
  check('rows under the failure notice are captioned as not being search results', list.innerHTML.indexOf('<div class="nm">Search failed</div>') === 0 && list.innerHTML.indexOf('class="nmh"') > 0 && list.innerHTML.indexOf('class="nmh"') < list.innerHTML.indexOf('data-id="' + id(1) + '"'));
  step('repaints and typing while failed', () => { run('rerender();', 'repaint'); els.get('q').value = 'zzfg'; fire('q', 'input'); run('go();', 'go typed'); answer('Search failed'); });
  check('a failure is announced once across repaints and further typing', said.join('|') === 'Search failed');
  step('retry fails again', () => { fire('q', 'keydown', { key: 'Enter' }); answer('Search failed'); });
  check('a retry with Enter that fails again is announced again', said.join('|') === 'Search failed||Search failed');
  // go() dropped the session rows; the page asks again after a failure, so the reply is delivered before the host-wide error.
  step('fatal after the failure', () => { deliver({ type: 'sessions', sn: run('sn', 'sn'), rows: [row(1)], total: 1, arch: [], archTotal: 0, max: 500 }); deliver({ type: 'error', message: 'The search worker keeps stopping' }); });
  check('a host-wide error after a failed search keeps the notice and the rows', list.innerHTML.includes('<div class="nm">Search failed</div>') && list.innerHTML.includes('data-id="' + id(1) + '"'));
  said.length = 0;
  step('timed-out search', () => fails('zzt', SLOW));
  check('a timed-out search shows and announces its own sentence', list.innerHTML.includes('<div class="nm">' + SLOW + '</div>') && said.join('|') === SLOW);
  said.length = 0;
  step('no match after a failure', () => fails('zzn', 'No matches'));
  check('a change from failure to no match is announced', said.join('|') === 'No matches');
  said.length = 0;
  step('Enter with no match again', () => { fire('q', 'keydown', { key: 'Enter' }); answer('No matches'); });
  check('Enter does not repeat a no-match announcement', said.length === 0);
  step('restore a failed search', () => deliver({ type: 'restore', max: 500, state: { query: 'zzr', results: [], searched: 'Search failed', subs: true, when: 'any', sort: 'time' }, history: [], archOpen: false, advOpen: false }));
  check('a panel rebuilt from a saved failure shows and announces it', list.innerHTML.includes('<div class="nm">Search failed</div>') && said.join('|') === 'Search failed');
  step('leave the failed state', () => { els.get('q').value = ''; run('go();', 'go empty'); });
  check('clearing a failed search empties the live region', said.join('|') === 'Search failed|');
  // Host side: both ways a search fails must post the shared code and save it, never a translated sentence the page cannot compare.
  const host = require('fs').readFileSync(path.join(__dirname, '..', '..', 'src', 'extension.ts'), 'utf8');
  check('the host reports worker errors and timeouts with the shared status codes', /searchFailed\(SEARCH_STATUS\.failed, base, sn\)/.test(host) && /searchFailed\(SEARCH_STATUS\.timedOut, base, sn\)/.test(host) && /private searchFailed\([\s\S]{0,200}results: \[\], searched \}\);[\s\S]{0,120}setState/.test(host) && !/l10n\.t\('Search failed'\)/.test(host));
  step('restore the request number', () => run('sn=' + sn0 + ';', 'restore sn'));
  step('search error', () => deliver({ type: 'error', message: 'Search timed out' }));
  step('short query', () => deliver({ type: 'short', message: 'Type at least 2 characters' }));
  step('results', () => deliver({ type: 'results', sn: 0, results: [hit(1)], searched: 'match' }));
  step('clear query', () => { els.get('q').value = ''; run('qSync();rerender();', 'clear'); deliver({ type: 'sessions', sn: 0, rows, total: 3, arch: [], archTotal: 0, max: 500 }); });
  // Item 7: in the All sessions list, open chats (with a dot) come before chats that are not open, with a divider between.
  const at = (x) => list.innerHTML.indexOf(x);
  const sessionsOnly = () => run("sessOn=true;lastQ='';hasResults=false;lastRs=[];lastMsg='';busy=false;", 'sessions only');
  step('open-first order', () => {
    sessionsOnly();
    deliver({ type: 'dots', map: { [id(7)]: { s: 'idle' } } });
    deliver({ type: 'sessions', sn: 0, rows: [row(5), row(6), row(7)], total: 3, arch: [], archTotal: 0, max: 500 });
  });
  const ordered = () => at('data-id="' + id(7) + '"') >= 0 && at('data-id="' + id(7) + '"') < at('class="osep"') && at('class="osep"') < at('data-id="' + id(5) + '"') && at('data-id="' + id(5) + '"') < at('data-id="' + id(6) + '"');
  check('open session sorts above newer sessions that are not open, with a divider (time sort)', ordered());
  step('title sort order', () => { run("sortSet('title');rerender();", 'sort title'); });
  check('open sessions first under another sort too', at('data-id="' + id(7) + '"') < at('class="osep"') && at('class="osep"') < at('data-id="' + id(5) + '"'));
  step('no open sessions', () => { run("sortSet('time');", 'sort time'); deliver({ type: 'dots', map: {} }); });
  check('no divider when no session is open', at('class="osep"') < 0);
  step('all open', () => deliver({ type: 'dots', map: { [id(5)]: { s: 'idle' }, [id(6)]: { s: 'idle' }, [id(7)]: { s: 'idle' } } }));
  check('no divider when every session is open', at('class="osep"') < 0);
  step('reset dots', () => deliver({ type: 'dots', map: {} }));
  // Project marker: in the all-projects list the row shows a folder icon, never the name as text. The full (escaped) name lives in aria-label and the tooltip.
  {
    const hostile = 'my<proj>&"x', escaped = 'my&lt;proj&gt;&amp;&quot;x';
    const rcFor = (on) => { run('all.checked=' + on + ';', 'all toggle'); return run('rcHtml(' + JSON.stringify(row(9, { project: hostile })) + ',false,Date.now())', 'rcHtml'); };
    const withAll = rcFor(true), without = rcFor(false);
    run('all.checked=false;', 'all reset');
    const pj = /<span class="pj"[^>]*>[\s\S]*?<\/span>/.exec(withAll);
    check('all-projects row shows a project folder icon', !!pj && pj[0].includes('<svg'));
    check('folder icon carries the escaped full name in aria-label and the tooltip', !!pj && pj[0].includes('aria-label="Project folder: ' + escaped + '"') && pj[0].includes('data-tip="Project folder\n' + escaped + '"'));
    check('folder icon never prints the project name as text or unescaped', !!pj && !pj[0].includes(hostile) && !/<\/svg>[^<]*[a-z]/i.test(pj[0]));
    check('no project icon when all-projects is off', !without.includes('class="pj"'));
  }
  // Project marker: in the all-projects list the row shows a folder icon, never the name as text. The full (escaped) name lives in aria-label and the tooltip.
  {
    const hostile = 'my<proj>&"x', escaped = 'my&lt;proj&gt;&amp;&quot;x';
    const rcFor = (on) => { run('all.checked=' + on + ';', 'all toggle'); return run('rcHtml(' + JSON.stringify(row(9, { project: hostile })) + ',false,Date.now())', 'rcHtml'); };
    const withAll = rcFor(true), without = rcFor(false);
    run('all.checked=false;', 'all reset');
    const pj = /<span class="pj"[^>]*>[\s\S]*?<\/span>/.exec(withAll);
    check('all-projects row shows a project folder icon', !!pj && pj[0].includes('<svg'));
    check('folder icon carries the escaped full name in aria-label and the tooltip', !!pj && pj[0].includes('aria-label="Project folder: ' + escaped + '"') && pj[0].includes('data-tip="Project folder\n' + escaped + '"'));
    check('folder icon never prints the project name as text or unescaped', !!pj && !pj[0].includes(hostile) && !/<\/svg>[^<]*[a-z]/i.test(pj[0]));
    check('no project icon when all-projects is off', !without.includes('class="pj"'));
  }

  // Sort, status filter and search tips live in the view title bar; the host posts setSort, setStatuses and setQuery.
  const KNOWN = ['file:', 'edited:', 'cmd:', 'tag:', 'sha:', 'pr:', 'branch:', 'last:', 'from:', 'digest:'];
  const { TIPS, SORT_LIST } = require('../../out/headerData');
  const tipEx = TIPS.flatMap((g) => g[1].map((t) => t[1]));
  check('the three header icon buttons and popovers are gone from the page', !/id="(srb|sfb|tpb|srm|sfm|tpm)"/.test(page) && !/class="hbs"/.test(page));
  check('tips list every parser prefix with an example', KNOWN.every((k) => tipEx.some((e) => e.startsWith(k))) && tipEx.length === KNOWN.length);
  check('sort list matches the sort keys the script accepts', run('JSON.stringify(SORTS.map(o=>o[0]))', 'sorts') === JSON.stringify(SORT_LIST.map((o) => o[0])));
  check('placeholder is the short text and the long hint is gone', /placeholder="Search"/.test(page) && !/placeholder="[^"]*file:/.test(page));
  step('host sets a sort', () => deliver({ type: 'setSort', sort: 'time' }));
  check('setSort applies and saves the sort', run('sort.value', 'sort') === 'time' && posted.some((p) => p.type === 'draft' && p.sort === 'time'));
  step('host sets a bad sort', () => deliver({ type: 'setSort', sort: 'bogus' }));
  check('unknown sort falls back to score', run('sort.value', 'sort2') === 'score');
  step('host turns a status off', () => deliver({ type: 'setStatuses', checked: ['normal', 'active'] }));
  check('setStatuses updates the filter', run('stOn.size', 'stOn') === 2 && run('stOn.has("tiny")', 'tiny') === false);
  step('reset status', () => run('stReset();', 'stReset'));
  check('status reset restores all and is saved', posted.some((p) => p.type === 'status' && p.checked.length === run('STATUS_KEYS.length', 'n')));
  step('host sets a query', () => deliver({ type: 'setQuery', query: 'file:extension.ts' }));
  check('setQuery fills the search box and runs it', els.get('q').value === 'file:extension.ts' && posted.some((p) => p.type === 'search' && p.query === 'file:extension.ts'));
  step('clear tip query', () => { els.get('q').value = ''; run('qSync();', 'qSync'); });
  check('sort and status are gone from the details panel', !/id="sort"/.test(page) && !/id="lbst"/.test(page));
  check('Export button is gone', !/id="exb"/.test(page) && !/>Export</.test(page));
  check('status Normal is renamed Mid-size', run('STATUS_LABELS.normal', 'label') === 'Mid-size' && !/Normal/.test(run('JSON.stringify(STATUS_LABELS)', 'labels')));
  // Messages from: the control, its plumbing into every request, the summary note and the query prefix.
  step('pick messages from you', () => { els.get('frm').value = 'you'; fire('frm', 'change'); });
  check('author choice is sent with the search and saved in the draft', posted.some((p) => p.type === 'draft' && p.from === 'you') && run('cur().from', 'cur') === 'you');
  check('summary notes a non-default author', run("fromNote()", 'note') === ' · from you only');
  step('query prefix wins over the drop-down', () => { els.get('q').value = 'x from:claude'; });
  check('from:claude (old alias) and from:agent both show the agent note', run('fromNote()', 'note2') === ' · from agent only' && (() => { els.get('q').value = 'x from:agent'; return run('fromNote()', 'note2b') === ' · from agent only'; })());
  step('restore author', () => { els.get('q').value = ''; deliver({ type: 'restore', max: 500, state: { query: '', results: [], searched: '', subs: true, when: 'any', sort: 'time', from: 'claude' }, history: [], archOpen: false, advOpen: false }); });
  check('restore sets the author drop-down', els.get('frm').value === 'agent');
  step('back to both', () => { els.get('frm').value = 'both'; fire('frm', 'change'); });
  check('both shows no note', run('fromNote()', 'note3') === '');

  // Neutral wording: no "claude" in the generated page except the from:claude alias handling.
  // The Session Manager "Keep Claude sessions warm" item (src/webviewSm.ts, id="smkw") names the product legitimately, like "Claude Code", so its phrases are allowlisted below.
  const left = [...page.matchAll(/.{0,30}claude.{0,30}/gi)].map((x) => x[0]).filter((x) => !/\|claude\||===\s*'claude'|\|claude\)|Claude Code|Claude activity|>Claude<|Claude's own work|Claude sessions|Claude settings/.test(x)); // also allowed: the product name in the New session button, the Activity diagram (label, center node), the Keep Claude sessions warm menu item (label and tooltip: "Claude sessions", "Claude settings") and comments
  check('no "claude" in the generated page outside the from:claude alias (' + left.slice(0, 3).join(' / ') + ')', left.length === 0);
  check('messages from drop-down is Both / You / Agent', /<option value="agent">agent<\/option>/.test(page) && !/value="claude"/.test(page));
  check('stat labels have a 1px top margin', /\.xs dt\{margin-top:1px/.test(page));
  // Color bars match the Activity view: a session with an Activity color keeps its bar however long it has been idle, in every kind of row.
  const cid = id(1), crow = (o) => JSON.stringify(row(1, Object.assign({ last: NOW - 86400e3 }, o))), bar = (js) => / cc cc3"/.test(run(js, js.slice(0, 40)));
  run("ccol={" + JSON.stringify(cid) + ":3};dots={};", 'color setup');
  check('a long-idle colored chat keeps its color bar', bar('rowHtml(' + crow({}) + ')'));
  // A hit found in a subagent is drawn inside its parent's row header, so the parent's bar covers it.
  check('a subagent search hit keeps the color bar', bar('rowHtml(' + crow({ hits: 1, snippet: 's', ranges: [], snipSub: 'agent' }) + ')'));
  // Archived rows go through rowHtml too; arch membership only adds the arc class in front of the color classes.
  run('arch=new Set([' + JSON.stringify(cid) + ']);', 'archive');
  check('an archived colored chat keeps its color bar', / arc( cur)? cc cc3"/.test(run('rowHtml(' + crow({}) + ')', 'rowHtml archived')));
  run('arch=new Set();ccol={};', 'uncolor');
  check('a chat without an Activity color has no bar', !/ cc /.test(run('rowHtml(' + crow({}) + ')', 'rowHtml uncolored')));
  // Tag editor: wraps, no visible hint, tooltip carries it.
  step('tag editor open', () => run('tagIn={id:' + JSON.stringify(id(1)) + ",v:''};", 'tagIn'));
  const tin = run('tagInput(' + JSON.stringify(id(1)) + ')', 'tagInput');
  check('no visible "Enter to add" text in the tag editor', !/>[^<]*Enter to add/.test(tin) && !/class="k"/.test(tin));
  check('tag input has the tooltip, accessible description and short placeholder', /data-tip="Enter to add · Esc to cancel"/.test(tin) && /aria-description="Enter to add, Escape to cancel"/.test(tin) && /placeholder="Add tag"/.test(tin));
  check('tag editor wraps with a 4px row gap, 80px input and ellipsis chips', /\.xt\{display:flex;flex-wrap:wrap;[^}]*row-gap:4px/.test(page) && /\.xin\{[^}]*flex:1 1 80px;min-width:80px/.test(page) && /\.xt \.ct\{[^}]*text-overflow:ellipsis/.test(page));
  step('tag editor close', () => run('tagIn=null;', 'tagIn off'));
  // Related zero pill is dimmed and the section still opens.
  step('back to the session list with two open cards', () => {
    run("sessOn=true;lastQ='';hasResults=false;lastRs=[];lastMsg='';busy=false;open.clear();", 'reset list');
    deliver({ type: 'sessions', sn: run('sn', 'sn'), rows, total: 3, arch: [], archTotal: 0, max: 500 });
    for (const n of [1, 3]) { run('openCard(' + JSON.stringify(id(n)) + ');rerender();', 'open ' + n); deliver(expandReply(n)); }
  });
  const rq3 = countPosts().filter((p) => p.id === id(3)).pop().rq;
  step('related count 0', () => { deliver({ type: 'counts', id: id(3), rq: rq3, part: 'rel', n: 0 }); run('rerender();', 'rr'); });
  const relSec = (n) => { const m = new RegExp('<section class="xrel"><div class="xh[^"]*" data-sec="rel:' + id(n) + '"[\\s\\S]*?</div>').exec(list.innerHTML); return m ? m[0] : ''; };
  check('Related header shows a dimmed 0 pill', /class="pill z"[^>]*>0</.test(relSec(3)));
  step('related count failed', () => { deliver({ type: 'counts', id: id(3), rq: rq3, part: 'rel', n: null }); run('rerender();', 'rr2'); });
  check('Related header still shows the dimmed 0 pill when the count is unknown', /class="pill z"[^>]*>0</.test(relSec(3)));
  step('open empty Related', () => { run("toggleSec('rel:' + " + JSON.stringify(id(3)) + ');', 'rel3'); deliver({ type: 'related', id: id(3), related: [] }); });
  check('empty Related opens and says so', /No other session touched the same files/.test(list.innerHTML) && /class="pill z"[^>]*>0</.test(relSec(3)));
  // Hand-over button feedback.
  step('handover busy', () => deliver({ type: 'handoverState', id: id(1), state: 'busy' }));
  check('hand-over button shows busy', /aria-busy="true"/.test(list.innerHTML) && /Copying\.\.\./.test(list.innerHTML));
  step('handover done', () => deliver({ type: 'handoverState', id: id(1), state: 'done' }));
  check('hand-over button shows Copied', />Copied</.test(list.innerHTML));
  step('handover cleared', () => deliver({ type: 'handoverState', id: id(1), state: '' }));
  asyncChecks.push(handoverChecks(check));
  roleChecks(check);
  // No font family or size in the generated CSS other than the VS Code variables (code/paths use the editor font).
  const css = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((x) => x[1]).join('\n');
  const fams = [...css.matchAll(/font-family:([^;}]*)/g)].map((x) => x[1].trim());
  check('every font-family is a VS Code variable or inherit (' + fams.filter((f) => !/^(var\(--vscode-(editor-)?font-family\)|inherit)$/.test(f)).join('|') + ')', fams.length > 0 && fams.every((f) => /^(var\(--vscode-(editor-)?font-family\)|inherit)$/.test(f)));
  const sizes = [...css.matchAll(/font-size:([^;}]*)/g)].map((x) => x[1].trim());
  check('every font-size is a VS Code variable or inherit (' + sizes.filter((f) => !/^(var\(--vscode-(editor-)?font-size\)|calc\(var\(--vscode-font-size\) - \d+px\)|inherit|\.\d+em|14px)$/.test(f)).join('|') + ')', sizes.every((f) => /^(var\(--vscode-(editor-)?font-size\)|calc\(var\(--vscode-font-size\) - \d+px\)|inherit|\.\d+em|14px)$/.test(f)));
  check('no font shorthand other than inherit', [...css.matchAll(/[;{\s]font:([^;}]*)/g)].every((x) => x[1].trim() === 'inherit'));

  // Item 2: Up and Down in the search box walk the history (the list is only reached from the newest end).
  step('history walk', () => {
    deliver({ type: 'history', history: ['beta', 'alpha'].map((query) => ({ query, cs: false, ww: false, any: false, re: false, all: false, subs: true, when: 'any', last: 0 })) });
    els.get('q').value = '';
    fire('q', 'keydown', { key: 'ArrowUp' });
  });
  check('ArrowUp shows the newest earlier search', els.get('q').value === 'beta');
  step('up again', () => fire('q', 'keydown', { key: 'ArrowUp' }));
  check('second ArrowUp goes further back', els.get('q').value === 'alpha');
  step('down', () => fire('q', 'keydown', { key: 'ArrowDown' }));
  check('ArrowDown comes forward again', els.get('q').value === 'beta');
  step('down to start', () => fire('q', 'keydown', { key: 'ArrowDown' }));
  check('ArrowDown past the newest restores what was typed', els.get('q').value === '');
  step('down on empty box', () => fire('q', 'keydown', { key: 'ArrowDown' }));
  check('ArrowDown in an empty box shows previous searches', els.get('q').value === 'beta');
  step('escape restores', () => fire('q', 'keydown', { key: 'Escape' }));
  check('Escape restores the typed text', els.get('q').value === '');
  step('list step does not take the search box arrows', () => fire(document, 'keydown', { key: 'ArrowUp', target: els.get('q') }));
  check('document handler leaves the search box alone', els.get('q').value === '');
  step('final rerender', () => run('rerender();', 'rerender'));
}

// Message-author filter on the real compiled modules: parser, options, windows, matching and expand.
function roleChecks(check) {
  const q = require(path.join(OUT, 'query.js')), w = require(path.join(OUT, 'window.js')), mo = require(path.join(OUT, 'msgOpts.js')), mt = require(path.join(OUT, 'match.js')), pr = require(path.join(OUT, 'parse.js'));
  const o = (x) => Object.assign({ all: false, cs: false, ww: false, re: false, when: 'any', subs: true, last: 0 }, x);
  check('parser reads from:you and from:claude and removes them from the text', q.parseQuery('from:you hello').from === 'you' && q.parseQuery('hello from:Claude').plain === 'hello' && q.parseQuery('from:claude').from === 'agent' && q.parseQuery('from:agent').from === 'agent' && q.parseQuery('from:bob x').from === undefined);
  check('compile takes the prefix first, then the option, then both', q.compile('a from:claude', o({ from: 'you' })).from === 'agent' && q.compile('a', o({ from: 'you' })).from === 'you' && q.compile('a', o()).from === 'both');
  check('options validate the author value', mo.opts({ from: 'you' }).from === 'you' && mo.opts({ from: 'claude' }).from === 'agent' && mo.opts({ from: 'agent' }).from === 'agent' && mo.opts({ from: 'x' }).from === 'both' && mo.opts({}).from === 'both');
  const texts = ['hello from me', 'hello from bot', 'hello again bot'], roles = [0, 1, 1];
  const rec = { text: texts.join(pr.SEP), ts: [1, 2, 3], ends: [], roles, cmds: [], cmdAt: [], lines: new Uint32Array(3) };
  let p = 0; texts.forEach((t, i) => { rec.ends.push(p + t.length); p += t.length + pr.SEP.length; });
  const cmp = (from) => Object.assign(q.compile('hello', o({ from })), { grams: [] });
  const run1 = (from) => mt.matchChat({ files: [], bloom: new Uint8Array(0), last: 3 }, cmp(from), { pins: new Set(), tags: {} }, 'x', () => rec, 10, w.topWinOf(0, from));
  check('both counts every message, you only user messages, agent only assistant messages', run1('both').hits === 3 && run1('you').hits === 1 && run1('agent').hits === 2 && run1('you').role === 0 && run1('agent').role === 1);
  check('hit counts and matching messages follow the author', run1('both').mc === 3 && run1('you').mc === 1 && run1('agent').mc === 2);
  check('author filter combines with last:N (last 1 message is Claude)', (() => { const h = mt.matchChat({ files: [], bloom: new Uint8Array(0), last: 3 }, cmp('you'), { pins: new Set(), tags: {} }, 'x', () => rec, 10, w.topWinOf(1, 'you')); return h === null; })());
  check('subagents are skipped for you only and kept for Claude', w.noSubs('you') && !w.noSubs('agent') && !w.noSubs('both') && !w.noSubs(undefined));
}


// Hand-over note on the real compiled modules: every card section is written, a missing part is "not available", the live gather obeys its deadline.
function handoverChecks(check) {
  const h = require(path.join(OUT, 'handover.js')), lv = require(path.join(OUT, 'handoverLive.js'));
  const d = { id: '00000000-0000-4000-8000-000000000001', title: 'Fix  the thing', folder: '/Users/x/proj', branch: 'feat/x', last: Date.now() - 3600e3, pct: 61, files: [{ path: '/Users/x/proj/a.ts', edited: true }] };
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const ok = { state: 'ok', top: '/Users/x/proj', branch: 'feat/x', upstream: 'origin/feat/x', ahead: 25, behind: 2, staged: 1, modified: 30, untracked: 2, fileTotal: 33,
    files: many(25, (i) => ({ s: 'M', p: 'f' + i + '.ts' })), commits: many(25, (i) => ({ sha: 'abc' + String(1000 + i), subject: 'subject ' + i })),
    worktrees: [{ path: '/Users/x/proj', branch: 'feat/x', detached: false, main: true, missing: false, here: true }, { path: '/Users/x/proj-wt', branch: 'fix/y', detached: false, main: false, missing: false, here: false }],
    prs: [{ number: 7, title: 'A PR', draft: true, review: 'approved' }] };
  const live = { git: ok, prUrls: new Map([[7, 'https://example.com/pr/7']]), prsOn: true, unc: ok, unp: ok, wt: ok, rel: [{ id: '00000000-0000-4000-8000-000000000009', title: 'Related one', shared: 3, last: 0, score: 9 }] };
  const t = h.handoverText(d, [], Date.now(), live);
  const heads = ['## Git', '## Uncommitted files', '## Unpushed commits', '## Worktrees', '## Related sessions'];
  check('hand-over note has every card section heading', heads.every((x) => t.includes(x)));
  check('hand-over note keeps the existing fields', /Session: Fix the thing/.test(t) && /Session id: 0000/.test(t) && /Project folder: \/Users\/x\/proj/.test(t) && /Git branch: feat\/x/.test(t) && /Last active:/.test(t) && /Context: 61% full/.test(t));
  check('hand-over Git section has branch, ahead/behind and PR number, title and url', /ahead 25, behind 2/.test(t) && /Pull request: #7 A PR \(open, draft, approved\) https:\/\/example\.com\/pr\/7/.test(t));
  check('hand-over lists at most 20 uncommitted files and 20 commits with the rest counted', (t.match(/^- M f\d+\.ts/gm) || []).length === 20 && /\(\+13 more\)/.test(t) && (t.match(/^- abc\d+ subject/gm) || []).length === 20 && /\(\+5 more\)/.test(t));
  check('hand-over worktrees mark this session and related lists title, id and shared files', /proj-wt \[fix\/y\]/.test(t) && /\(this session's\)/.test(t) && /Related one \(0000.*0009\) - 3 shared files/.test(t));
  check('hand-over note has no "claude"', !/claude/i.test(t));
  const none = h.handoverText(d, [], Date.now(), {});
  check('missing parts are written as not available, never dropped', heads.every((x) => none.includes(x)) && (none.match(/Not available/g) || []).length === 5);
  check('a failed git part says why', /Not available: Git is unavailable/.test(h.handoverText(d, [], Date.now(), { git: { state: 'error', reason: 'Git is unavailable: x' } })));
  check('empty related says so', /No other session touched the same files/.test(h.handoverText(d, [], Date.now(), { rel: [] })));
  const hang = new Promise(() => {});
  const deps = (load, request) => ({ request, log() {}, folders: () => [], prsOn: () => true, gitLive: { load } });
  const fast = async (cwd, part) => ({ live: Object.assign({}, ok, { fileTotal: 1 }), targets: part === 'git' ? { urls: new Map([[7, 'u']]) } : undefined });
  const req = async (m) => (m.t === 'chatCwd' ? '/r' : []);
  return lv.gatherLive('x', deps(fast, req), 200).then((g) => {
    check('gather returns every part when all answer', g.git && g.unc && g.unp && g.wt && Array.isArray(g.rel) && g.prUrls.get(7) === 'u');
    const t0 = Date.now();
    const stuck = (cwd, part) => (part === 'wt' ? hang : fast(cwd, part));
    return lv.gatherLive('x', deps(stuck, req), 150).then((g2) => {
      check('a stuck part is left out at the deadline while the others are kept', Date.now() - t0 < 1500 && !g2.wt && g2.git && g2.unc);
      return lv.gatherLive('x', deps((c, p) => Promise.reject(new Error('boom')), () => Promise.reject(new Error('no'))), 150).then((g3) => check('failing services never throw', !g3.git && !g3.rel));
    });
  }).catch((e) => fail('handover gather', e)).then(() => {});
}

// Current-chat highlight, archived row dimming and the Archived header (source and pure-function checks).
{
  const fs = require('fs');
  const need = (what, cond) => { if (!cond) { fail(what, new Error('check failed')); } };
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', f), 'utf8');
  const { currentChat, tabByLabel } = require(path.join(OUT, 'currentChat.js'));
  const { parseTabInfo } = require(path.join(OUT, 'stateDb.js'));
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  const tabs = [{ id: A, title: 'Fix publish.py versio…' }, { id: B, title: 'Review publish scrip…' }];
  need('active Claude tab label picks its session (truncated title prefix)', tabByLabel('Review publish script and docs', tabs) === B && tabByLabel('Fix publish.py version', tabs) === A);
  need('ambiguous or unknown label picks nothing', tabByLabel('Something else', tabs) === undefined && tabByLabel('x', [{ id: A, title: 'x…' }, { id: B, title: 'x…' }]) === undefined);
  need('focused tab wins over last activation', currentChat({ activeLabel: 'Review publish script', tabs, last: A, here: [A] }) === B);
  need('unmatched Claude tab falls back to last activation, non-Claude editor too', currentChat({ activeLabel: 'zzz', tabs, last: A, here: [] }) === A && currentChat({ tabs, last: B, here: [] }) === B);
  need('no tabs: the single live session of this window, never a guess among several', currentChat({ tabs: [], here: [A] }) === A && currentChat({ tabs: [], here: [A, B] }) === '');
  const ti = parseTabInfo(JSON.stringify({ panelTabSessions: [{ sessionId: A, title: 'T' }], lastActivationSessionId: B + '1792466454852' }));
  need('state db parse: tab titles and last activated id', ti && ti.info[0].id === A && ti.info[0].title === 'T' && ti.last === B);
  const { RENDER } = require(path.join(OUT, 'webviewRender.js'));
  const wrap = new Function('return (function(){' + RENDER.slice(RENDER.indexOf('const EMOJI_RE'), RENDER.indexOf('function hdHtml')) + '\nreturn emojiWrap;})()')();
  const w = wrap('📅 Fix <mark>cal</mark> ❤️ ok');
  need('emoji wrapped in a span outside tags, search marks intact', w === '<span class="em">📅</span> Fix <mark>cal</mark> <span class="em">❤️</span> ok' && wrap('plain 123') === 'plain 123');
  const { ARCH_CSS, ARCH_JS } = require(path.join(OUT, 'webviewArchive.js'));
  need('archived rows dim the title and grey the emoji', /\.r\.arc \.hd \.t\{color:color-mix/.test(ARCH_CSS) && /\.em\{filter:grayscale\(1\)\}/.test(ARCH_CSS));
  need('Archived header: "Archived sessions", same style as other section headers, smaller pill (font-size minus 2px, 16px tall)', /<span class="sn">'\+esc\(L_SIDEBAR\.archivedSessions\)\+'</.test(ARCH_JS) && require(path.join(OUT, 'stringsSidebar.js')).SIDEBAR_STRINGS.archivedSessions === 'Archived sessions' && /\.sl \.pill\{[^}]*font-size:calc\(var\(--vscode-font-size\) - 2px\);line-height:16px/.test(ARCH_CSS));
  const css = require(path.join(OUT, 'webviewCss.js')).CSS, js = src('webviewJs.ts'), rd = src('webviewRender.ts');
  // The rule is what separates the no-match notice from the rows under it; the markup checks cannot see a lost border.
  // contrastBorder leads the chain: only high-contrast themes define it, and there it is the color made to be seen.
  need('no-match notice is closed by a rule, using the contrast border in high-contrast themes', /\.nm\{[^}]*border-bottom:1px solid var\(--vscode-contrastBorder,var\(--vscode-widget-border,var\(--vscode-descriptionForeground\)\)\)/.test(css));
  need('current row uses list selection variables (active and inactive) and bold title', /\.r\.cur>\.rh\{background:var\(--vscode-list-inactiveSelectionBackground\)/.test(css) && /html:not\(\.nf\) \.r\.cur>\.rh\{background:var\(--vscode-list-activeSelectionBackground\)/.test(css) && /\.r\.cur \.hd \.t\{font-weight:600\}/.test(css));
  need('row gets cur class from the dots message; focus toggles nf', /\(r\.id===curId\?' cur':''\)/.test(rd) && /curId=d\.cur\|\|''/.test(js) && /classList\.toggle\('nf'/.test(js));
  const ext = src('extension.ts');
  need('active tab changes repost the current session; dots message carries cur', /tabGroups\.onDidChangeTabs\(tabMoved\)/.test(ext) && /type: 'dots'.*cur: this\.currentId\(\)/.test(ext));
  need('no inline style in the new markup', !/style=/.test(ARCH_JS + rd.slice(rd.indexOf('function emojiWrap'), rd.indexOf('function hdHtml'))));
}

// Context popover: a click on a row's ring slot (data-a="ctx") opens the popover with the token bar and the Context details,
// and must not open or expand the row (the shared click handler stops data-a clicks). Escape closes it.
function ctxPopChecks(rid, check, step) {
  const pop = els.get('ctxp');
  const id3 = () => '00000000-0000-4000-8000-000000000003'; // row 3 has no ctx field
  check('the panel has a hidden context popover using the shared .pop box', !!pop && pop.hidden === true && /id="ctxp" class="pop tipc" role="dialog"/.test(page));
  // The dialog is named by its heading (id="ctxh", in both the details and the empty message) and can take focus itself when it has no button.
  check('the context popover is labelled by its heading and focusable as a dialog', /id="ctxp" class="pop tipc" role="dialog" aria-labelledby="ctxh" tabindex="-1"/.test(page) && !/id="ctxp"[^>]*aria-label=/.test(page));
  // The slot button's name carries the status words and the context percent; its ring and dot are hidden from assistive tech (no role=img nested in a button).
  const slotM = /<span class="rs[^"]*" role="button" tabindex="0" data-a="ctx"[^>]*aria-label="([^"]*)">([\s\S]*?<\/svg><\/span>(?:<span [^>]*><\/span>)?)<\/span>/.exec(els.get('list').innerHTML);
  check('the slot button is named with the status and context percent, and its children are aria-hidden', !!slotM && /\. Context 61% full: show details$/.test(slotM[1]) && !/role="img"/.test(slotM[2]) && /class="rg[^"]*" aria-hidden="true"/.test(slotM[2]));
  // Context fill shows once per row: the ring. The percent pill is gone; the ring's hover text carries the percent against the model window.
  check('rows have no context pill and the ring hover text gives percent and window tokens', !/class="cp[ "]/.test(els.get('list').innerHTML) && /data-tip="Context 61% full\n619\.4k of 1M tokens/.test(els.get('list').innerHTML));
  check('a row with context data renders its ring slot as a button', new RegExp('<span class="rs[^"]*" role="button" tabindex="0" data-a="ctx"').test(els.get('list').innerHTML));
  // The stub DOM cannot hold real nodes, so the click target is a stub whose closest() answers like the slot inside the row.
  const slot = mkEl('slot'); slot.dataset.a = 'ctx'; H.ctx.__slot = slot;
  H.ctx.__ev = { target: { closest: (s) => (s === '.r' ? { dataset: { id: rid } } : s === '[data-a]' ? slot : null) }, stopPropagation() {} };
  const before = posted.length;
  step('ring slot click', () => run('onClick(__ev);', 'ring slot click'));
  check('ring slot click opens the popover with the bar and the Context details', pop.hidden === false && /class="cxb/.test(pop.innerHTML) && /<b id="ctxh">Context 61% full<\/b>/.test(pop.innerHTML) && /<dt>Model<\/dt>/.test(pop.innerHTML) && /data-a="resume"/.test(pop.innerHTML) && slot.getAttribute('aria-expanded') === 'true');
  check('ring slot click does not open or expand the row', run('open.has(' + JSON.stringify(rid) + ')', 'open state') === false && !posted.slice(before).some((p) => p.type === 'open' || p.type === 'expand'));
  // Tooltip veto: the ring and dot inside the open popover's own slot must not show a tooltip over it (they re-showed it on the next mouseover before).
  const tipEl = els.get('tip'), inSlot = { dataset: { tip: 'x' }, closest: (q) => (q === '.rs[data-a=ctx]' ? { closest: (r) => (r === '.r' ? { dataset: { id: rid } } : null) } : null), setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, right: 10, width: 10, height: 10 }) };
  H.ctx.__tel = inSlot; tipEl.hidden = true;
  step('tooltip over the open slot', () => run('tipper.show(__tel);', 'tip show'));
  check('no tooltip is shown for the ring or dot inside the open popover slot', tipEl.hidden === true);
  // Positive control: the same element, with the same config minus skip, does show a tooltip. Without this the check above would also pass
  // if html() returned '' for the stub, so it proves the veto (and nothing else) hides the tip.
  step('tooltip without the veto', () => run('makeTip(Object.assign({},tipCfg,{skip:undefined})).show(__tel);', 'tip control'));
  check('positive control: without skip the same element shows a tooltip', tipEl.hidden === false && tipEl.innerHTML !== '');
  step('hide the control tooltip', () => run('tipHide();', 'tip control hide'));
  step('Escape on the popover', () => fire(document, 'keydown', { key: 'Escape' }));
  check('Escape closes the context popover', pop.hidden === true && run('ctxId', 'ctx state') === '');
  // Empty-data tap: a slot whose chat has no context data still gives a visible outcome (message in the popover), never a silent return.
  H.ctx.__eid = id3(rid); const popF0 = pop.focused || 0;
  step('empty-data slot tap', () => run('ctxOpen(__eid, __slot);', 'ctx empty open'));
  check('a tap on a chat without context data shows the "No context data" message', pop.hidden === false && /No context data for this chat/.test(pop.innerHTML));
  // The empty popover has no button, so focus moves to the dialog itself instead of staying behind on the slot.
  check('the empty-data popover takes focus itself (no button to focus) and is still named by ctxh', pop.focused === popF0 + 1 && /id="ctxh"/.test(pop.innerHTML));
  step('Escape on the empty popover', () => fire(document, 'keydown', { key: 'Escape' }));
  check('Escape closes the empty-data popover', pop.hidden === true);
  // Digest layout-drift line of the status area: shown with its Show Output action, which posts digestOutput; hidden on an empty text.
  const dgw = els.get('dgw');
  check('drift line: the status area has the element, hidden at start', !!dgw && dgw.hidden === true);
  step('drift counts arrive', () => deliver({ type: 'digestDrift', text: 'Session file layout changed: 2 digests could not read dialog answers', action: 'Show Output' }));
  check('drift line: shown with its text and the Show Output action', dgw.hidden === false && dgw.innerHTML.includes('2 digests could not read dialog answers') && dgw.innerHTML.includes('data-a="dgout"') && dgw.innerHTML.includes('Show Output'));
  const outBefore = posted.filter((m) => m.type === 'digestOutput').length;
  step('Show Output click', () => fire('dgw', 'click', { target: Object.assign(mkEl('dgoutBtn'), { closest: (s) => (s === '[data-a="dgout"]' ? {} : null) }) }));
  check('drift line: Show Output posts digestOutput', posted.filter((m) => m.type === 'digestOutput').length === outBefore + 1);
  step('drift cleared', () => deliver({ type: 'digestDrift', text: '', action: 'Show Output' }));
  check('drift line: hidden when both counts are 0 (empty text)', dgw.hidden === true && dgw.innerHTML === '');
}

// file:/edited: attribution and the row's file icon: stored Windows paths against forward-slash queries, a mention-only
// chat, and what the row, its tooltip and the card list show for each.
function touchChecks(check) {
  const lib = (m) => require(path.join(OUT, m + '.js'));
  const { compile } = lib('query'), { matchChat } = lib('match'), { touchFields } = lib('touch'), { latestOf, latestFields } = lib('latest'), { expandChat } = lib('search');
  const o = { cs: false, ww: false, re: false, any: false, subs: false, when: 'any', last: 0 }, ctx = { pins: new Set(), tags: {} };
  const EDITED = 'D:\\w\\src\\a.ts', READ = 'D:\\w\\src\\b.ts';
  const chat = { id: 'c', files: [{ path: EDITED, edited: true }, { path: READ, edited: false }], bloom: new Uint8Array(64).fill(255), mtime: 1, last: 1 };
  const text = 'see lib/zz.ts';
  const rec = { text, ends: [text.length], ts: [1], roles: [0], cmds: [], cmdAt: [], lines: [1] };
  const ix = { rec: () => rec, subsOf: () => [] };
  const find = (q) => {
    const c = compile(q, o), hit = matchChat(chat, c, ctx, 'c', () => rec, 1);
    if (!hit) { return null; }
    return Object.assign({ c, snippet: hit.snippet }, latestFields(latestOf(hit, []), hit, []), touchFields([chat], c, 1));
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const a = find('file:src/a.ts'), b = find('file:src/b.ts'), e = find('edited:src/a.ts'), m = find('file:lib/zz.ts'), both = find('file:src/a.ts file:lib/zz.ts');
  check('file: with forward slashes matches a backslash path and reports it edited with the stored path', !!a && a.touch === 'edited' && same(a.touched, { edited: [EDITED], read: [], mentioned: false }) && a.snipPath === true);
  check('file: reports a read file as read with the stored path', !!b && b.touch === 'read' && same(b.touched, { edited: [], read: [READ], mentioned: false }));
  check('edited: with forward slashes matches a backslash path', !!e && e.touch === 'edited' && same(e.touched.edited, [EDITED]));
  check('edited: does not match a file that was only read', find('edited:src/b.ts') === null);
  check('a mention-only chat is mentioned, never read or edited, and draws no echoed snippet', !!m && m.touch === 'mentioned' && same(m.touched, { edited: [], read: [], mentioned: true }) && m.snipPath === true);
  check('a chat with an edit and a mention keeps both', !!both && both.touch === 'edited' && both.touched.mentioned === true && same(both.touched.edited, [EDITED]));
  // macOS and Linux store forward slashes already: the normalizer must leave that matching as it was.
  const MAC = '/Users/x/proj/test/a_test.dart', MACR = '/Users/x/proj/test/b_test.dart';
  const mac = Object.assign({}, chat, { files: [{ path: MAC, edited: true }, { path: MACR, edited: false }] });
  const macFind = (q) => {
    const c = compile(q, o);
    return matchChat(mac, c, ctx, 'c', () => rec, 1) ? touchFields([mac], c, 1) : null;
  };
  const me = macFind('edited:test/a_test.dart'), mf = macFind('file:test/a_test.dart'), mr = macFind('file:test/b_test.dart');
  check('macOS paths: file: and edited: match and keep the stored path', !!me && !!mf && me.touch === 'edited' && mf.touch === 'edited' && same(me.touched.edited, [MAC]) && same(mf.touched.edited, [MAC]));
  check('macOS paths: a read file is read, and edited: does not match it', !!mr && mr.touch === 'read' && same(mr.touched.read, [MACR]) && macFind('edited:test/b_test.dart') === null);
  const files = (r) => expandChat(ix, chat, r.c, o, ctx, 0).files;
  check('the card lists the real file for a match and no file for a mention', same(files(a), [{ path: EDITED, edited: true }]) && same(files(m), []));
  const row = (r) => ({ file: '/x.jsonl', id: 'touch-row', title: 'T', hits: 1, last: 1, snippet: r.snippet, ranges: [], score: 0, project: 'p', msgs: 1, first: 1, edited: 0, size: 1, snipPath: r.snipPath, touch: r.touch, touched: r.touched });
  const html = (r) => run('rowHtml(' + JSON.stringify(row(r)) + ')', 'touch row');
  const ha = html(a), hm = html(m);
  check('a path-only row has the file icon, its accessible name with the path, and no snippet or meta line', /class="tc ed" role="img" aria-label="Edited or written\n[^"]*a\.ts" data-tip="k:touch"/.test(ha) && /class="hd tch"/.test(ha) && !/class="s"|class="mt"/.test(ha));
  check('a mention row says mentioned, not read, and does not echo the query', /aria-label="Mentioned in text or commands"/.test(hm) && !/Read or searched|lib\/zz\.ts|class="s"/.test(hm));
  const tip = run('tipTouch(' + JSON.stringify(row(both)) + ')', 'touch tip');
  check('the tooltip lists each kind present', /<b>Edited or written<\/b><p class="tsm">D:\\w\\src\\a\.ts<\/p>/.test(tip) && /<b>Mentioned in text or commands<\/b>$/.test(tip));
  const cmd = Object.assign(row(a), { snippet: 'git log', snipPath: undefined });
  check('a row with a real snippet keeps its line', /<div class="s" data-tip="k:snip">git log<\/div>/.test(run('rowHtml(' + JSON.stringify(cmd) + ')', 'snippet row')));
}

function report() { H.report('panel script ran ' + posted.length + ' posts, no exceptions'); }
