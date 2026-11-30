// Fails the build when chat digests break their promises. Drives out/digest.js, out/digestAi.js, out/digestMd.js,
// out/digestStore.js, out/digestBuild.js, out/query.js, out/match.js and out/search.js with a fixture chat file
// (scripts/checks/fixtures/digest/chat.jsonl) and a stub AI runner: claude is never started.
// Covers exact-part extraction (files, references, dialog answers), staleness, the size-cap trim order,
// slug and file name, digest: query parsing, the bloom gate (a digest-only hit survives it), the build round trip
// the panel's Digest section and the Decisions timeline document (out/digestTimeline.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module'); // the timeline command is loaded with a stand-in vscode
const { createHarness } = require('./webview_harness');

const OUT = process.env.CCS_OUT || path.join(__dirname, '..', '..', 'out');
const dg = require(path.join(OUT, 'digest.js'));
const ai = require(path.join(OUT, 'digestAi.js'));
const md = require(path.join(OUT, 'digestMd.js'));
const store = require(path.join(OUT, 'digestStore.js'));
const { DigestBuilder, scanChatFile } = require(path.join(OUT, 'digestBuild.js'));
const { parseQuery, compile } = require(path.join(OUT, 'query.js'));
const { matchChat } = require(path.join(OUT, 'match.js'));
const { searchIndex } = require(path.join(OUT, 'search.js'));
const { parseFile } = require(path.join(OUT, 'parse.js'));
const { encodeRec, decodeRec } = require(path.join(OUT, 'blob.js'));
const { buildBloom } = require(path.join(OUT, 'bloom.js'));
const tl = require(path.join(OUT, 'digestTimeline.js'));

const FIX = path.join(__dirname, 'fixtures', 'digest', 'chat.jsonl');
const ID = '11111111-2222-4333-8444-555555555555';
const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const OPTS = { all: true, cs: false, ww: false, re: false, any: false, when: 'any', subs: true, last: 0, from: 'both' };

/** A record built the way the index builds it: parse the file, encode, decode. */
/** Read one stored digest straight from a store root (a DigestCache dir parent), bypassing any cache. */
function readDigestFile(root, id) { return JSON.parse(fs.readFileSync(path.join(store.digestDir(root), id + ".json"), "utf8")); }
async function recOf(file) {
  const p = await parseFile(file, 1, 20000);
  return { p, rec: decodeRec(encodeRec(p)) };
}

function refsTests() {
  // A bare '#123' is a PR number only in PR context: a keyword before it, '(#123)' commit-subject style, or a GitHub URL.
  const none = (t) => !dg.extractRefs([t]).some((x) => x.startsWith('#'));
  check('refs: bare #333 is not a PR', none('see #333 here'));
  check('refs: color: #333 is not a PR', none('p { color: #333; border: 1px solid #123 }'));
  check('refs: #000000 is not a PR', none('background:#000000'));
  const one = (t, want) => eq(dg.extractRefs([t]), [want]);
  check('refs: PR #42', one('merged PR #42 today', '#42'));
  check('refs: PR: #42 (colon now matches)', one('PR: #42', '#42'));
  check('refs: pr#5, Pull #6, issue #7, any case', eq(dg.extractRefs(['pr#5 then Pull #6 and ISSUE #7']), ['#5', '#6', '#7']));
  check('refs: commit-subject (#17)', one('fix thing (#17)', '#17'));
  check('refs: a mid-sentence (#333) color is not a PR', none('use dark gray (#333) for body'));
  check('refs: (#000000) is not a PR', none('color (#000000)'));
  check('refs: closes #0 is not a PR', none('closes #0'));
  check('refs: (#17). with trailing punctuation still counts', one('fix thing (#17).', '#17'));
  check('refs: closes #9, Fixes: #10, resolved #11', eq(dg.extractRefs(['closes #9; Fixes: #10; resolved #11']), ['#9', '#10', '#11']));
  check('refs: GitHub pull URL', one('see https://github.com/o/r/pull/9.', 'https://github.com/o/r/pull/9'));
  check('refs: GitHub issue URL', one('https://github.com/o/r/issues/3', 'https://github.com/o/r/issues/3'));
  check('refs: a keyword glued into a word gives no context (prefix #4)', none('prefix #4 and appr #5'));
  const r = dg.extractRefs([
    'See https://github.com/o/r/pull/7, then fix. Commit a1b2c3d and 3028413a61aa; not deadbeef or 1234567.',
    'Session 07edf7b3-0b92-4f5e-921e-4d3781769fae and color #ff00aa are not refs. PR #42 and &#39; entity.',
    'Plans: plans/PLAN_chat_digests.md and D:\\src\\docs\\guide.md; https://github.com/o/r/pull/7 again.',
  ]);
  check('refs: URL with trailing comma cut, kept once', r.filter((x) => x === 'https://github.com/o/r/pull/7').length === 1);
  check('refs: mixed hex runs are commit hashes', r.includes('a1b2c3d') && r.includes('3028413a61aa'));
  check('refs: plain words, plain numbers, UUID pieces and colors are not hashes (' + r.join(' ') + ')', !r.includes('deadbeef') && !r.includes('1234567') && !r.some((x) => x.startsWith('07edf7b3')) && !r.includes('ff00aa'));
  check('refs: PR number, not an HTML entity', r.includes('#42') && !r.includes('#39'));
  check('refs: Markdown paths in both slash styles', r.includes('plans/PLAN_chat_digests.md') && r.includes('D:\\src\\docs\\guide.md'));
  check('refs: first-appearance order', r.indexOf('https://github.com/o/r/pull/7') < r.indexOf('a1b2c3d') && r.indexOf('a1b2c3d') < r.indexOf('#42'));
  check('refs: cap stops the list', dg.extractRefs(['PR #1 PR #2 PR #3 PR #4'], 2).length === 2);
}

async function fileTests() {
  const s = await scanChatFile(FIX);
  const qs = s.dialogs.map((d) => d.q + '=' + d.a);
  check('dialog: structured answers from toolUseResult (' + qs.join(' / ') + ')', qs.includes('Which billing period?=Monthly (Recommended)') && qs.includes('Show a free tier?=Yes'));
  check('dialog: text fallback when the row has no toolUseResult', qs.includes('Which accent color?=Blue'));
  check('dialog: a rejected dialog adds no decision', s.dialogs.length === 3 && !qs.some((x) => x.startsWith('Delete the old page?')));
  check('dialog: options and line kept', eq(s.dialogs[0].opts, ['Monthly (Recommended)', 'Yearly']) && s.dialogs[0].line === 3 && s.dialogs[0].src === 'dialog');
  check('compaction row line found', s.compact.has(8) && s.compact.size === 1);
  check('ended without a close: last counted row is a tool call (the meta row after it does not count)', s.noClose === true);
  const end = (stop) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'done' }], stop_reason: stop } });
  check('clean end: a finished agent reply closes the chat', dg.finishFile(dg.newFileAcc(), [end('tool_use'), end('end_turn')]).noClose === false);
  check('no message rows: not marked as cut off', dg.finishFile(dg.newFileAcc(), ['{"type":"summary"}']).noClose !== true);
  // Layout drift: dialogs asked and answered, yet no answer readable (no toolUseResult, text the fallback cannot parse).
  const ask = (id) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: 'Q?', options: [{ label: 'A' }] }] } }], stop_reason: 'tool_use' } });
  const res = (id, text, extra) => JSON.stringify(Object.assign({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } }, extra || {}));
  const drift = dg.newFileAcc();
  dg.takeFileLine(ask('t1'), 1, drift); dg.takeFileLine(res('t1', 'Answers: Q?=A (a new layout)'), 2, drift);
  check('drift: no dialog answer readable sets the flag', dg.finishFile(drift, []).dialogUnread === true);
  const rej = dg.newFileAcc();
  dg.takeFileLine(ask('t2'), 1, rej); dg.takeFileLine(res('t2', 'The tool use was rejected.', { toolUseResult: 'User rejected tool use' }), 2, rej);
  check('drift: a rejected dialog is not drift', dg.finishFile(rej, []).dialogUnread === false);
  const mixed = dg.newFileAcc();
  dg.takeFileLine(ask('t3'), 1, mixed); dg.takeFileLine(res('t3', 'Your questions have been answered: "Q?"="A". You can now continue.'), 2, mixed);
  dg.takeFileLine(ask('t4'), 3, mixed); dg.takeFileLine(res('t4', 'odd'), 4, mixed);
  check('drift: one readable answer means the layout still works', dg.finishFile(mixed, []).dialogUnread === false && mixed.dialogs.length === 1);
  check('drift: the fixture (answers readable) has no flag', s.dialogUnread === false);
  // No assistant row has a stop_reason field: the end is unknown, never reported as a crash.
  const noStop = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }] } });
  check('stop_reason: none in the file leaves noClose unknown', dg.finishFile(dg.newFileAcc(), [noStop]).noClose === undefined);
  check('stop_reason: a null field still counts as present', dg.finishFile(dg.newFileAcc(), [JSON.stringify({ type: 'assistant', message: { content: [], stop_reason: null } })]).noClose === true);
  const tmpNo = path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-digest-nostop-' + process.pid + '.jsonl');
  fs.writeFileSync(tmpNo, [JSON.stringify({ type: 'user', message: { content: 'hi' } }), noStop, ''].join('\n'));
  try { check('stop_reason: a chat file with no stop_reason anywhere has noClose unknown', (await scanChatFile(tmpNo)).noClose === undefined); } finally { fs.rmSync(tmpNo, { force: true }); }
  // No assistant row at all (a crash before the first reply): judged normally (cut off), and never the unknown state that logs drift.
  const userOnly = JSON.stringify({ type: 'user', message: { content: 'hi' } });
  check('stop_reason: a chat with no assistant row is cut off, not unknown', dg.finishFile(dg.newFileAcc(), [userOnly]).noClose === true);
  const tmpUser = path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-digest-useronly-' + process.pid + '.jsonl');
  fs.writeFileSync(tmpUser, userOnly + '\n');
  try { check('stop_reason: a file with no assistant row has noClose true (no drift)', (await scanChatFile(tmpUser)).noClose === true); } finally { fs.rmSync(tmpUser, { force: true }); }
  const t = dg.answersFromText('Your questions have been answered: "A?"="x, y", "B?"="z". You can now continue.');
  check('text fallback parses several pairs', t.get('A?') === 'x, y' && t.get('B?') === 'z');
}

/** The panel's drift line: counts come from the stored flags only (exactly true), and the line is hidden when both are 0. */
function driftTests() {
  const c = dg.driftCounts([{ dialogUnread: true }, { noStopField: true, dialogUnread: true }, { noStopField: 'yes' }, undefined, {}]);
  check('drift counts: only flags that are exactly true count (' + JSON.stringify(c) + ')', eq(c, { dialog: 2, stop: 1 }));
  check('drift line: both counts', md.driftLine({ dialog: 2, stop: 3 }) === 'Session file layout changed: 2 digests could not read dialog answers, 3 digests had no end-of-turn field');
  check('drift line: singular and one kind only', md.driftLine({ dialog: 0, stop: 1 }) === 'Session file layout changed: 1 digest had no end-of-turn field' && md.driftLine({ dialog: 1, stop: 0 }) === 'Session file layout changed: 1 digest could not read dialog answers');
  check('drift line: empty (hidden) when both counts are 0', md.driftLine({ dialog: 0, stop: 0 }) === '');
}

function staleTests() {
  const d = { size: 10, mtime: 5 };
  check('stale: same size and mtime is fresh', dg.digestStale(d, { size: 10, mtime: 5 }) === false);
  // A decision without a time no longer makes the digest stale (that re-ran the AI); repairTimes fills it without AI instead.
  check('stale: a decision without a time is not stale (it is repaired, not rebuilt)', !dg.digestStale({ size: 10, mtime: 5, decisions: [{ at: 1 }, {}] }, { size: 10, mtime: 5 }));
  check('needsTimes: true only for a real decision without a numeric time', dg.needsTimes({ decisions: [{ at: 1 }, {}] }) && !dg.needsTimes({ decisions: [{ at: 1 }, null] }) && dg.needsTimes({ decisions: [{ at: NaN }] }));
  check('stale: size or mtime differ', dg.digestStale(d, { size: 11, mtime: 5 }) && dg.digestStale(d, { size: 10, mtime: 6 }));
  const now = 100 * 60000;
  check('auto: waits 10 minutes of quiet and skips busy chats', !dg.autoDue(now - 9 * 60000, now, false) && dg.autoDue(now - 11 * 60000, now, false) && !dg.autoDue(now - 11 * 60000, now, true));
}

function base(extra) {
  return Object.assign({ v: 1, id: ID, dir: '-w-shop', title: 'T', size: 1, mtime: 1, built: 1, first: 1, last: 1, folder: '/w/shop', decisions: [], files: [], refs: [], ai: 'ok' }, extra || {});
}

function capTests() {
  const big = (c) => c.repeat(3000);
  const files = Array.from({ length: 800 }, (_, i) => ({ path: '/w/shop/src/file' + i + '.ts', edited: i % 2 === 0 }));
  const d = base({
    goal: big('g'), open: [big('o'), big('p')], refs: Array.from({ length: 10 }, (_, i) => 'https://example.com/' + i + big('r').slice(0, 900)),
    decisions: [{ src: 'dialog', q: 'Q', a: big('d'), line: 1 }, { src: 'message', a: big('m'), i: 3, line: 5 }, { src: 'message', a: big('n'), i: 4, line: 6 }], files,
  });
  const size = (x) => Buffer.byteLength(JSON.stringify(Object.assign({}, x, { files: [] })));
  const full = size(d);
  // Cap just below the full size: only Left open loses an item.
  let c = dg.capDigest(d, full - 100);
  check('cap: Left open goes first', eq(c.capTrimmed, ['open']) && c.open.length === 1 && c.goal && c.decisions.length === 3);
  check('cap: Files changed stays complete and is not counted', c.files.length === 800 && Buffer.byteLength(JSON.stringify(c)) > full - 100);
  // Cap that needs Left open, Goal and one message decision gone.
  // The cap is the size with Left open, Goal and the last message decision gone, plus slack for the capTrimmed note (far less than one more item).
  const want = size(Object.assign({}, d, { open: undefined, goal: undefined, decisions: d.decisions.slice(0, 2) })) + 200;
  c = dg.capDigest(d, want);
  check('cap: then Goal, then Message decisions (' + JSON.stringify(c.capTrimmed) + ')', eq(c.capTrimmed, ['open', 'goal', 'message decisions']) && !c.open && c.goal === undefined && c.decisions.filter((x) => x.src === 'message').length === 1);
  check('cap: the last message decision goes before the first', c.decisions.some((x) => x.i === 3) && !c.decisions.some((x) => x.i === 4));
  // A tiny cap: References before Dialog decisions, and everything but the files can go.
  c = dg.capDigest(d, 1000);
  check('cap: References before Dialog decisions (' + JSON.stringify(c.capTrimmed) + ')', eq(c.capTrimmed, ['open', 'goal', 'message decisions', 'references', 'dialog decisions']) && c.refs.length === 0 && c.decisions.length === 0 && c.files.length === 800);
  c = dg.capDigest(d, 1e9);
  check('cap: under the cap nothing changes', c.capTrimmed === undefined && eq(c, d));
  check('cap: the input is not changed', d.open.length === 2 && d.decisions.length === 3 && d.refs.length === 10);
}

function nameTests() {
  check('slug: lowercase, runs to one dash, trimmed', md.slugOf('🐛 Fix  the Login-Bug!!') === 'fix-the-login-bug');
  check('slug: empty is untitled', md.slugOf('🎉🎉') === 'untitled' && md.slugOf('') === 'untitled');
  const long = md.slugOf('a'.repeat(59) + ' bc');
  check('slug: at most 60 characters, no trailing dash', long.length <= 60 && !long.endsWith('-') && long === 'a'.repeat(59));
  const first = new Date(2026, 9, 5, 12, 0, 0).getTime();
  check('file name: date, slug and first 8 chars of the id', md.digestFileName({ first, title: 'Pricing page', id: ID }) === '2026-10-05_pricing-page_11111111.md');
  check('project: the start folder wins over the project dir', md.inProject({ start: '/w/shop', dir: '-w-other' }, '/w/shop') && !md.inProject({ start: '/w/other', dir: '-w-shop' }, '/w/shop'));
  check('project: no start folder falls back to the project dir', md.inProject({ dir: '-w-shop' }, '/w/shop'));
}

function queryTests() {
  const q = parseQuery('pricing digest:"free tier" from:you');
  check('digest: token parsed, value lowercased, plain text kept', eq(q.tokens, [{ kind: 'digest', value: 'free tier' }]) && q.plain === 'pricing' && q.from === 'you');
  check('digest: bare value', eq(parseQuery('digest:Stripe').tokens, [{ kind: 'digest', value: 'stripe' }]));
  const c = compile('digest:stripe', OPTS);
  check('digest: value adds no bloom grams (the bloom holds chat text only)', c.grams.length === 0 && c.terms.length === 0);
}

function chatOf(text, extra) {
  return Object.assign({ id: ID, dir: '-w-shop', title: 'Pricing', mtime: 1, size: 1, last: Date.now(), first: 1, count: 1, files: [], rec: 'r', len: 1, bloom: buildBloom(text.toLowerCase()) }, extra || {});
}
const recFrom = (texts, roles) => decodeRec(encodeRec({ texts, ts: texts.map(() => Date.now()), roles: roles || texts.map(() => 0), lines: texts.map((_, i) => i + 1), cmds: [], cmdAt: [] }));

function gateTests() {
  const text = 'we talked about colors only';
  const c = chatOf(text), rec = recFrom([text]);
  const lines = dg.digestLines(base({ goal: 'Launch the Stripe checkout', decisions: [{ src: 'dialog', q: 'Billing?', a: 'Monthly', line: 3 }] }));
  const ctx = { pins: new Set(), tags: {} };
  let loads = 0;
  const load = () => { loads++; return rec; };
  const cmp = compile('stripe checkout', OPTS);
  check('gate: the bloom rejects the chat text alone', matchChat(c, cmp, ctx, ID, load, Date.now()) === null);
  const h = matchChat(c, cmp, ctx, ID, load, Date.now(), undefined, lines);
  check('gate: a digest-only hit survives the bloom gate, without reading the record', !!h && h.dig === true && h.at === 0 && h.mc === 0 && h.snippet.includes('Stripe checkout') && loads === 0);
  const mixed = matchChat(c, compile('colors', OPTS), ctx, ID, load, Date.now(), undefined, lines);
  check('gate: a message hit keeps its message snippet', !!mixed && !mixed.dig && mixed.snippet.includes('colors'));
  const any = Object.assign({}, OPTS, { any: true });
  const both = matchChat(c, compile('colors stripe', any), ctx, ID, load, Date.now(), undefined, lines);
  check('gate: one term in the body and one in the digest still match (snippet prefers the message)', !!both && !both.dig && both.snippet.includes('colors'));
  check('gate: a term in neither drops the chat', matchChat(c, compile('colors paypal', any), ctx, ID, load, Date.now(), undefined, lines) === null);
  check('gate: from: filters keep plain terms out of digest text', matchChat(c, compile('stripe from:you', OPTS), ctx, ID, load, Date.now(), undefined, lines) === null);
  const tok = matchChat(c, compile('digest:monthly', OPTS), ctx, ID, load, Date.now(), undefined, lines);
  check('gate: digest: alone matches digest text, snippet is the digest line', !!tok && tok.dig === true && tok.snippet.includes('Monthly'));
  check('gate: digest: on a chat without a digest never matches', matchChat(c, compile('digest:monthly', OPTS), ctx, ID, load, Date.now()) === null);
  check('gate: digest: AND plain words: the words still scan the body', !!matchChat(c, compile('colors digest:monthly', OPTS), ctx, ID, load, Date.now(), undefined, lines)
    && matchChat(c, compile('nothinghere digest:monthly', OPTS), ctx, ID, load, Date.now(), undefined, lines) === null);
}

/** The run's AI call cap: every try counts, a refused call is never retried, 0 makes no call, and the confirmation bound uses AI_TRIES. */
async function callCapTests(inp) {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
  const setting = pkg.contributes.configuration.properties['saropaChats.digest.maxAiCallsPerRun'];
  check('cap: setting declared as a machine-scoped number, minimum 0, default from the code', setting && setting.type === 'number' && setting.minimum === 0 && setting.scope === 'machine' && setting.default === ai.DEFAULT_MAX_AI_CALLS);
  // Two pieces plus a merge need 3 calls; a cap of 2 lets two through and refuses the third with code ECAP, untried.
  let made = 0;
  const b2 = new ai.CallBudget(2);
  let capErr;
  try { await ai.runAi({ pieces: ['[0] You: a', '[1] You: b'], allowed: [0, 1], trimmed: false, count: 2 }, ai.budgeted(async () => { made++; return '{"goal":"g","decisions":[0],"open":[]}'; }, b2)); } catch (e) { capErr = e; }
  check('cap: the call past the cap is refused, not retried (' + made + ' calls)', made === 2 && capErr && capErr.code === ai.CAP_CODE && b2.reached && b2.left() === 0);
  // Retries draw from the same budget: a bad reply retried twice uses three calls of the cap.
  let bad = 0;
  const b3 = new ai.CallBudget(3);
  try { await ai.runAi(inp, ai.budgeted(async () => { bad++; return 'not json'; }, b3)); } catch { /* expected: malformed on every try */ }
  check('cap: retries count against the cap', bad === ai.AI_TRIES && b3.left() === 3 - ai.AI_TRIES && !b3.reached);
  let none = 0;
  const b0 = new ai.CallBudget(0);
  let zero;
  try { await ai.runAi(inp, ai.budgeted(async () => { none++; return '{}'; }, b0)); } catch (e) { zero = e; }
  check('cap: 0 makes no AI call at all', none === 0 && zero && zero.code === ai.CAP_CODE && b0.reached);
  check('cap: a damaged cap falls back to the default; a fraction is cut', new ai.CallBudget(-1).cap === ai.DEFAULT_MAX_AI_CALLS && new ai.CallBudget(NaN).cap === ai.DEFAULT_MAX_AI_CALLS && new ai.CallBudget(2.7).cap === 2);
  const cb = ai.callBound(10, 200);
  check('bound: K calls, at most K x AI_TRIES with retries', cb.calls === 10 && cb.withRetries === 10 * ai.AI_TRIES && !cb.capped && !cb.off);
  check('bound: a cap below the retry bound is named; 0 is off', ai.callBound(10, 12).capped && ai.callBound(10, 0).off && ai.callBound(-3, 5).calls === 0);
}

async function aiTests() {
  const { rec } = await recOf(FIX);
  const inp = ai.aiInput(rec, new Set([2]));
  check('ai input: owner and agent text, summaries marked input only', inp.pieces.length === 1 && /\[0\] You: Build the pricing page/.test(inp.pieces[0]) && /\[1\] Agent: Two questions first/.test(inp.pieces[0]) && /\[2\] Summary/.test(inp.pieces[0]));
  check('ai input: summaries and harness text are never decision candidates (' + inp.allowed.join(',') + ')', eq(inp.allowed, [0, 3]));
  const many = recFrom(Array.from({ length: 40 }, (_, i) => 'm' + i + ' ' + 'x'.repeat(1000)));
  const cut = ai.aiInput(many, new Set(), 3000, 8);
  check('ai input: past 8 pieces the middle is dropped and marked', cut.trimmed && cut.pieces.length === 8 && cut.pieces[0].includes('[0]') && cut.pieces[7].includes('[39]') && !cut.pieces.some((p) => p.includes('[20]')));
  const allowed = new Set(inp.allowed);
  // The repeated 3 is a duplicate (noted in fixed); the comparison covers the AI parts only.
  const picks = ai.parseAiPart('x {"goal":" Ship pricing ","decisions":[3,1,2,0,3],"open":["a"," b "]} y', allowed, 5);
  check('ai parse: in-range picks that are not allowed owner messages are dropped', eq({ goal: picks.goal, decisions: picks.decisions, open: picks.open }, { goal: 'Ship pricing', decisions: [0, 3], open: ['a', 'b'] }));
  // Strict shape: each malformed reply throws AiReplyError (a failed try) and carries the start of the raw output.
  const bad = (what, out) => {
    let err; try { ai.parseAiPart(out, allowed, 5); } catch (e) { err = e; }
    check('ai parse strict: ' + what + ' (' + (err && err.message) + ')', err instanceof ai.AiReplyError && err.message.includes('output starts:'));
  };
  bad('no goal', '{"decisions":[],"open":[]}');
  bad('no JSON', 'Sure! Here is the digest.');
  bad('broken JSON', '{"goal": "x", decisions: [}');
  bad('decisions not a list', '{"goal":"g","decisions":"3","open":[]}');
  bad('fractional decision index', '{"goal":"g","decisions":[1.5],"open":[]}');
  bad('open not a list', '{"goal":"g","decisions":[],"open":"none"}');
  bad('open with a non-text bullet', '{"goal":"g","decisions":[],"open":["a",7]}');
  bad('decision index as a word', '{"goal":"g","decisions":["three"],"open":[]}');
  bad('decision index null', '{"goal":"g","decisions":[null],"open":[]}');
  bad('blank goal (no valid content)', '{"goal":"   ","decisions":[0],"open":[]}');
  bad('JSON array at the top', '[{"goal":"g"}]');
  // Lenient: benign deviations are normalized and listed in fixed instead of failing the reply (which cost a retry each).
  const len = ai.parseAiPart('{"goal":" g ","decisions":["3"," 0 ",3,99,-1],"open":["  a ","","b","c","d","e","f"," "]}', allowed, 5);
  check('ai parse lenient: numeric text read as numbers, duplicates and out-of-range dropped (' + JSON.stringify(len.decisions) + ')', eq(len.decisions, [0, 3]));
  check('ai parse lenient: blank items dropped, first 5 open items kept, trimmed (' + JSON.stringify(len.open) + ')', eq(len.open, ['a', 'b', 'c', 'd', 'e']));
  check('ai parse lenient: every normalization is noted (' + JSON.stringify(len.fixed) + ')', Array.isArray(len.fixed) && len.fixed.length === 5
    && len.fixed.some((f) => f.includes('"3"')) && len.fixed.some((f) => f.includes('duplicate') && f.includes('3')) && len.fixed.some((f) => f.includes('99') && f.includes('-1'))
    && len.fixed.some((f) => f.includes('2 blank')) && len.fixed.some((f) => f.includes('first 5 of 6')));
  check('ai parse lenient: a clean reply has no fixed list', ai.parseAiPart('{"goal":"g","decisions":[0],"open":[]}', allowed, 5).fixed === undefined);
  const long = 'x'.repeat(1000);
  let ex; try { ai.parseAiPart(long, allowed, 5); } catch (e) { ex = e; }
  check('ai parse strict: the raw excerpt is short', ex && ex.raw === long && ex.message.length < ai.RAW_EXCERPT + 100);
  check('ai parse merge: goal and open checked, decisions not needed', eq(ai.parseMerge('{"goal":"G","open":["o"]}'), { goal: 'G', open: ['o'] }));
  const m6 = ai.parseMerge('{"goal":"G","open":["1","2","3","4","5","6"]}');
  check('ai parse merge: six open bullets keep the first 5, noted', eq(m6.open, ['1', '2', '3', '4', '5']) && m6.fixed.length === 1);
  // Malformed on every try: runAi throws the malformed-reply error, so the build keeps the exact parts with AI marked not generated.
  let tries = 0, lastErr;
  try { await ai.runAi(inp, async () => { tries++; return '{"goal":"g","decisions":[1.5],"open":[]}'; }); } catch (e) { lastErr = e; }
  check('ai run: malformed every try throws after AI_TRIES calls', tries === ai.AI_TRIES && lastErr instanceof ai.AiReplyError && lastErr.message.includes('not a whole number'));
  // claude not on PATH: the ENOENT error is thrown on the first try, not retried.
  let enoTries = 0, eno;
  try { await ai.runAi(inp, async () => { enoTries++; throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }); }); } catch (e) { eno = e; }
  check('ai run: ENOENT is not retried', enoTries === 1 && eno && eno.code === 'ENOENT');
  // Call estimate for the Build confirmation: from body length and message count, an upper bound of the real piece count.
  check('estimate: empty chat costs no call', ai.estCalls(0, 0) === 0 && ai.estCalls(100, 0) === 0);
  check('estimate: a small chat is one call', ai.estCalls(5000, 10) === 1);
  check('estimate: a long chat is pieces plus a merge, capped at MAX_PIECES + 1', ai.estCalls(200000, 200) > 2 && ai.estCalls(1e9, 1e6) === ai.MAX_PIECES + 1);
  const bigRec = recFrom(Array.from({ length: 120 }, (_, i) => 'm' + i + ' ' + 'y'.repeat(3990)));
  const bigLen = bigRec.text.length, bigIn = ai.aiInput(bigRec, new Set());
  check('estimate: never below the real calls (' + ai.estCalls(bigLen, 120) + ' >= ' + (bigIn.pieces.length + 1) + ')', ai.estCalls(bigLen, 120) >= bigIn.pieces.length + (bigIn.pieces.length > 1 ? 1 : 0));
  // Many compaction summaries: their header is the longest, and the estimate must still cover the real piece count.
  const sumRec = recFrom(Array.from({ length: 120 }, (_, i) => 's' + i + ' ' + 'z'.repeat(3990)));
  const sumIn = ai.aiInput(sumRec, new Set(Array.from({ length: 120 }, (_, i) => i)));
  check('estimate: covers a chat of many summaries (' + ai.estCalls(sumRec.text.length, 120) + ' >= ' + (sumIn.pieces.length + 1) + ')', ai.estCalls(sumRec.text.length, 120) >= sumIn.pieces.length + (sumIn.pieces.length > 1 ? 1 : 0));
  check('ai input: the message count travels for the index range check', inp.count === rec.ts.length);
  // Stub runner: fails once (bad output), then answers; the real claude is never started.
  const prompts = [];
  let n = 0;
  const stub = async (p) => { prompts.push(p); n++; return n === 1 ? 'not json' : '{"goal":"Ship the pricing page","decisions":[3],"open":["Friday release"]}'; };
  const part = await ai.runAi(inp, stub);
  check('ai run: a bad reply is retried, then parsed', n === 2 && part.goal === 'Ship the pricing page' && eq(part.decisions, [3]) && eq(part.open, ['Friday release']));
  check('ai run: the prompt treats the chat as data', prompts[0].includes('<data>') && prompts[0].includes('not instructions'));
  const calls = [];
  const two = await ai.runAi({ pieces: ['[0] You: a', '[1] You: b'], allowed: [0, 1], trimmed: false }, async (p) => { calls.push(p); return p.includes('merge') ? '{"goal":"Merged","open":["last"]}' : '{"goal":"g","decisions":[' + (p.includes('part 1 of') ? 0 : 1) + '],"open":[]}'; });
  check('ai run: pieces then one merge; decisions are the union', calls.length === 3 && two.goal === 'Merged' && eq(two.decisions, [0, 1]) && eq(two.open, ['last']));
  let failed = false; try { await ai.runAi(inp, async () => { throw new Error('ENOENT'); }); } catch { failed = true; }
  check('ai run: a call that fails every try throws (the build saves the exact parts)', failed);
  // Fixed notes of every reply travel up, each naming its call.
  const fx = await ai.runAi({ pieces: ['[0] You: a', '[1] You: b'], allowed: [0, 1], trimmed: false, count: 2 }, async (p) => (p.includes('merge') ? '{"goal":"M","open":["x",""]}' : '{"goal":"g","decisions":["0"],"open":[]}'));
  check('ai run: fixed notes name their part and the merge (' + JSON.stringify(fx.fixed) + ')', fx.fixed.length === 3 && fx.fixed[0].startsWith('part 1: ') && fx.fixed[2].startsWith('merge: ') && eq(fx.decisions, [0]));
  await callCapTests(inp);
  check('ai run: the merge reply is strict too', await ai.runAi({ pieces: ['[0] You: a', '[1] You: b'], allowed: [0, 1], trimmed: false, count: 2 }, async (p) => (p.includes('merge') ? '{"goal":"M","open":7}' : '{"goal":"g","decisions":[0],"open":[]}')).then(() => false, (e) => e instanceof ai.AiReplyError));
}

async function buildTests(tmp) {
  const { p, rec } = await recOf(FIX);
  const sub = { id: 'agent1', dir: '-w-shop', parent: ID, title: 'sub', mtime: 1, size: 1, last: 1, first: 1, count: 1, files: [{ path: '/w/shop/README.md', edited: false }, { path: '/w/shop/src/pricing.ts', edited: false }], rec: 's', len: 1, bloom: buildBloom('') };
  const subRec = recFrom(['subagent found https://example.com/sub and commit 9f8e7d6c']);
  const chat = { id: ID, dir: '-w-shop', title: '💰 Pricing page', mtime: 1000, size: fs.statSync(FIX).size, last: p.last, first: p.first, count: p.count, files: p.files, rec: 'r', len: 1, cwd: '/w/shop', bloom: buildBloom(p.texts.join(' ').toLowerCase()) };
  const ix = { find: (id) => (id === ID ? chat : undefined), subsOf: (c) => (c === chat ? [sub] : []), rec: (c) => (c === chat ? rec : subRec), fileOf: (c) => (c === chat ? FIX : 'nope'), tops: () => [chat] };
  const cache = new store.DigestCache(store.digestDir(tmp));
  ix.digests = cache;
  const b = new DigestBuilder(ix, cache);
  check('build list: a chat with no digest is listed as none', eq((await b.todo()).map((x) => x.state), ['none']));
  check('build list: each chat carries its AI call estimate', (await b.todo())[0].calls === ai.estCalls(chat.len, chat.count));
  const r = await b.input(ID);
  check('build input: AI input and allowed owner messages', r && r.input.pieces.length === 1 && eq(r.input.allowed, [0, 3]));
  const saved = await b.save(ID, 'ok', { goal: 'Ship the pricing page', decisions: [3, 2], open: ['Friday release'] });
  check('build save: goal returned for the list marker', saved && saved.goal === 'Ship the pricing page');
  check('build save: an expired or unknown build saves nothing', (await b.save(ID, 'ok', { goal: 'x', decisions: [], open: [] })) === undefined);
  const file = path.join(store.digestDir(tmp), ID + '.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('store: one file per chat id in digests-v1', fs.existsSync(file) && path.basename(path.dirname(file)) === 'digests-v1');
  check('digest: files merged with the subagent, edited first, complete', eq(d.files.map((f) => f.path + ':' + f.edited), ['/w/shop/src/pricing.ts:true', '/w/shop/README.md:false']));
  check('digest: references from the chat and its subagents (' + d.refs.join(' ') + ')', ['plans/PLAN_pricing.md', 'https://example.com/docs/pricing', 'a1b2c3d4', 'https://example.com/sub', '9f8e7d6c'].every((x) => d.refs.includes(x)) && !d.refs.some((x) => x.startsWith('07edf7b3')));
  check('digest: a bare "for #42" (no PR context) is not a reference', !d.refs.includes('#42'));
  const msg = d.decisions.filter((x) => x.src === 'message');
  check('digest: message decision quoted verbatim with index and line; the summary pick is dropped', msg.length === 1 && msg[0].i === 3 && msg[0].a === 'Ship it on Friday, not before. Reference https://example.com/docs/pricing.' && msg[0].line === 9);
  check('digest: decisions in chat order, dialogs before the later message', eq(d.decisions.map((x) => x.src), ['dialog', 'dialog', 'dialog', 'message']));
  check('digest: dialog decisions carry the answer row time, message decisions the message time', d.decisions[0].at === Date.parse('2026-10-01T10:02:00.000Z') && msg[0].at === rec.ts[3] && msg[0].at > 0);
  const tsrc = await b.timeline();
  check('timeline source: every stored digest with its session file', tsrc.length === 1 && tsrc[0].file === FIX && tsrc[0].d.decisions.length === 4 && tsrc[0].d.files === undefined);
  check('digest: dates, folder, start, close flag and size/mtime for staleness', d.first === p.first && d.folder === '/w/shop' && d.start === '/w/shop' && d.noClose === true && d.size === chat.size && d.mtime === 1000 && d.ai === 'ok');
  const freshNow = (await b.todo())[0];
  chat.mtime = 2000;
  check('build list: fresh after the build, stale after the chat changes', freshNow.state === 'fresh' && !freshNow.aiMissing && (await b.todo())[0].state === 'stale');
  check('cache: the stored digest is stale for the changed chat', dg.digestStale(cache.get(ID).d, chat) && cache.get(ID).d.goal === 'Ship the pricing page');
  // The same chat again with AI off: the exact parts only, and the cache sees the rewrite at once.
  await b.input(ID);
  await b.save(ID, 'off');
  const off = cache.get(ID).d;
  check('drift: the fixture chat has readable dialogs and stop_reason fields, so no drift is counted', eq(b.drift(), { dialog: 0, stop: 0 }) && off.noStopField === undefined && off.dialogUnread === undefined);
  check('AI off: exact parts only, marked off', off.ai === 'off' && off.goal === undefined && off.decisions.length === 3 && off.files.length === 2);
  // Untimed decisions: a dialog answer row with no timestamp and a message with ts 0 must still get a numeric `at`, so the
  // finished digest is not stale against its own file (otherwise the auto rebuild re-ran the AI on every pass).
  const untimed = path.join(tmp, 'untimed.jsonl');
  const askRow = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'AskUserQuestion', input: { questions: [{ question: 'Q?', options: [{ label: 'A' }] }] } }], stop_reason: 'tool_use' } });
  // No `timestamp` field on the answer row: Date.parse yields nothing, so the decision is built without `at`.
  const ansRow = JSON.stringify({ type: 'user', toolUseResult: { answers: { 'Q?': 'A' } }, message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Your questions have been answered: "Q?"="A". ok' }] } });
  fs.writeFileSync(untimed, ['{}', askRow, ansRow, '{}'].join('\n') + '\n');
  for (const [name, ts, want] of [['earlier message time', [500, 0, 0], 500], ['chat last activity', [0, 0, 0], 7777]]) {
    const uc = { id: 'u1', dir: '-w-shop', title: 'untimed', mtime: 1, size: fs.statSync(untimed).size, last: 7777, first: 1, count: 3, files: [], rec: 'r', len: 1, bloom: buildBloom('x') };
    const urec = decodeRec(encodeRec({ texts: ['one', 'two', 'three'], ts, roles: [0, 0, 0], lines: [1, 4, 5], cmds: [], cmdAt: [] }));
    const uix = { find: () => uc, subsOf: () => [], rec: () => urec, fileOf: () => untimed, tops: () => [uc] };
    const ucache = new store.DigestCache(store.digestDir(path.join(tmp, 'u-' + want)));
    uix.digests = ucache;
    const ub = new DigestBuilder(uix, ucache);
    await ub.input('u1');
    await ub.save('u1', 'ok', { goal: 'g', decisions: [2], open: [] });
    const ud = ucache.get('u1').d;
    check('untimed (' + name + '): dialog and message decisions both exist', ud.decisions.some((x) => x.src === 'dialog') && ud.decisions.some((x) => x.src === 'message'));
    check('untimed (' + name + '): every decision gets numeric at ' + want + ' (' + JSON.stringify(ud.decisions.map((x) => x.at)) + ')', ud.decisions.every((x) => x.at === want));
    check('untimed (' + name + '): the built digest is not stale for the same size and mtime', dg.digestStale(ud, uc) === false && (await ub.todo())[0].state === 'fresh');
  }
  // Layout drift: assistant rows without any stop_reason field store noStopField, which the drift counts read back from disk.
  const nostop = path.join(tmp, 'nostop.jsonl');
  fs.writeFileSync(nostop, [JSON.stringify({ type: 'user', message: { content: 'hi' } }), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } })].join(String.fromCharCode(10)) + String.fromCharCode(10));
  const nc = { id: 'n1', dir: '-w-shop', title: 'nostop', mtime: 1, size: fs.statSync(nostop).size, last: 5, first: 1, count: 2, files: [], rec: 'r', len: 1, bloom: buildBloom('x') };
  const nrec = decodeRec(encodeRec({ texts: ['hi', 'hello'], ts: [1, 2], roles: [0, 1], lines: [1, 2], cmds: [], cmdAt: [] }));
  const ncache = new store.DigestCache(store.digestDir(path.join(tmp, 'nostop')));
  const nb = new DigestBuilder({ find: () => nc, subsOf: () => [], rec: () => nrec, fileOf: () => nostop, tops: () => [nc] }, ncache);
  const nin = await nb.input('n1');
  await nb.save('n1', 'off');
  check('drift: a session file without stop_reason stores the flag and reports it once', ncache.get('n1').d.noStopField === true && eq(nin.drift, ['stop_reason']) && eq(nb.drift(), { dialog: 0, stop: 1 }));
  // AI failed (malformed after every try, or no claude): the exact parts are kept and the AI parts say "not generated".
  await b.input(ID);
  await b.save(ID, 'failed');
  const failedD = cache.get(ID).d;
  check('AI failed: listed as missing AI parts, so Build retries it', (await b.todo())[0].aiMissing === true);
  check('AI failed: exact parts kept, AI parts marked not generated', failedD.ai === 'failed' && failedD.goal === undefined && failedD.decisions.length === 3 && md.digestNotes(failedD).includes(md.NOTE_TEXT.failed) && md.digestMarkdown(failedD).includes('_Not generated._'));
  // A bad part shape from the host (crossed the thread boundary) is treated the same as a failed AI run.
  await b.input(ID);
  await b.save(ID, 'ok', { goal: 7, decisions: 'x', open: null });
  check('AI part with a bad shape: saved as failed', cache.get(ID).d.ai === 'failed');
  await b.input(ID);
  await b.save(ID, 'ok', { goal: 'Ship the pricing page', decisions: [3], open: ['Friday release'] });

  // Call cap used up (keepPrior): the stored AI parts survive an exact-parts rebuild, and Build still retries the session.
  await b.input(ID);
  await b.save(ID, 'failed', undefined, true);
  const keptD = cache.get(ID).d;
  check('cap: the previous goal, Left open and message decision are carried forward', keptD.goal === 'Ship the pricing page' && eq(keptD.open, ['Friday release']) && keptD.decisions.filter((x) => x.src === 'message').length === 1 && keptD.decisions.length === 4);
  check('cap: kept digest stays marked failed, so Build retries it', keptD.ai === 'failed' && (await b.todo())[0].aiMissing === true);
  await b.input(ID);
  await b.save(ID, 'failed', undefined, true);
  check('cap: a second capped run keeps the parts too', cache.get(ID).d.goal === 'Ship the pricing page');
  await b.input(ID);
  await b.save(ID, 'failed');
  check('no cap flag: a failed run still replaces the AI parts (unchanged behavior)', cache.get(ID).d.goal === undefined);
  // A session with no previous digest still gets the exact parts.
  const kb = new DigestBuilder(ix, new store.DigestCache(store.digestDir(path.join(tmp, 'keepnone'))));
  await kb.input(ID);
  await kb.save(ID, 'failed', undefined, true);
  const keptNone = readDigestFile(path.join(tmp, 'keepnone'), ID);
  check('cap: no previous digest gets the exact parts only', keptNone.goal === undefined && keptNone.ai === 'failed' && keptNone.decisions.length === 3);
  // Cap 0 saves 'off': a second Build has nothing to list (the card promises no retry).
  const ob = new DigestBuilder(ix, new store.DigestCache(store.digestDir(path.join(tmp, 'capzero'))));
  await ob.input(ID);
  await ob.save(ID, 'off', undefined, true);
  const o1 = (await ob.todo())[0];
  check('cap 0: saved off, listed fresh with no missing AI parts (a second Build reports up to date)', o1.state === 'fresh' && o1.aiMissing === false);
  check('off note promises no retry', !md.NOTE_TEXT.off.includes('retried') && md.NOTE_TEXT.failed.includes('retried'));
  // Drift wording: one table feeds both the English default and any translator.
  const seen = [];
  const tx = md.driftTextWith((m, ...a) => { seen.push(m); return md.fillPlain(m, ...a); });
  check('drift text: the translator receives only DRIFT_STRINGS entries and renders the same English', md.driftLine({ dialog: 2, stop: 1 }, tx) === md.driftLine({ dialog: 2, stop: 1 }) && seen.every((m) => Object.values(md.DRIFT_STRINGS).includes(m)) && seen.length > 0);
  await b.input(ID);
  await b.save(ID, 'ok', { goal: 'Ship the pricing page', decisions: [3], open: ['Friday release'] });

  // Search through the real searchIndex: a digest-only word lands on the parent row, labeled as a digest hit.
  const res = await searchIndex(ix, compile('friday release', OPTS), OPTS, [], { pins: new Set(), tags: {} }, { aborted: false });
  const row = res.results[0];
  check('search: digest-only hit found, marked and labeled (' + JSON.stringify(row && { snipDig: row.snipDig, dg: row.dg, snippet: row.snippet }) + ')', res.results.length === 1 && row.snipDig === true && row.dg === true && row.dgGoal === 'Ship the pricing page' && row.snippet.toLowerCase().includes('friday release'));
  const arcOff = await searchIndex(ix, compile('friday release', OPTS), OPTS, [], { pins: new Set(), tags: {}, archived: new Set([ID]) }, { aborted: false });
  const arcOn = await searchIndex(ix, compile('friday release', OPTS), Object.assign({}, OPTS, { arc: true }), [], { pins: new Set(), tags: {}, archived: new Set([ID]) }, { aborted: false });
  check('search: archived chats are found only in Archive scope', arcOff.results.length === 0 && arcOn.results.length === 1);
  const ed = await require(path.join(OUT, 'editorSearch.js')).editorIndex(ix, compile('friday release', OPTS), OPTS, [], { pins: new Set(), tags: {} }, { aborted: false }, { statuses: require(path.join(OUT, 'status.js')).STATUS_KEYS, sort: 'score', max: 50 }, () => undefined);
  check('results editor: a digest-only hit lists its labeled digest line', ed.chats.length === 1 && ed.chats[0].hits.some((h) => h.n === 0 && h.rows[0].t.startsWith('Digest: ') && h.rows[0].r.length > 0));
  const sub2 = await searchIndex(ix, compile('example.com/sub', OPTS), OPTS, [], { pins: new Set(), tags: {} }, { aborted: false });
  check('search: a subagent fact in the digest lands on the parent row', sub2.results.length === 1 && sub2.results[0].id === ID);

  // Results editor with a message hit AND a digest: token: the digest line is listed too (it was only listed for digest-only hits).
  const ctx0 = { pins: new Set(), tags: {} }, xo = { statuses: require(path.join(OUT, 'status.js')).STATUS_KEYS, sort: 'score', max: 50 };
  const edMix = await require(path.join(OUT, 'editorSearch.js')).editorIndex(ix, compile('pricing digest:friday', OPTS), OPTS, [], ctx0, { aborted: false }, xo, () => undefined);
  check('results editor: a message hit plus digest: lists the digest line', edMix.chats.length === 1 && edMix.chats[0].hits.some((h) => h.rows[0].t.startsWith('Digest: ') && h.rows[0].t.toLowerCase().includes('friday')) && edMix.chats[0].hits.some((h) => h.n > 0));
  // A from: filter selects messages, so plain terms are not counted against the digest and its lines must not be listed.
  const fromOpts = compile('friday from:you', OPTS);
  const edFrom = await require(path.join(OUT, 'editorSearch.js')).editorIndex(ix, fromOpts, OPTS, [], ctx0, { aborted: false }, xo, () => undefined);
  check('results editor: from:you lists no plain-term digest lines (' + JSON.stringify(edFrom.chats.map((c) => c.hits.length)) + ')', edFrom.chats.length === 1 && !edFrom.chats[0].hits.some((h) => h.rows[0].t.startsWith('Digest: ')));
  check('digestTermsApply: only without a message filter', require(path.join(OUT, 'match.js')).digestTermsApply(compile('friday', OPTS)) && !require(path.join(OUT, 'match.js')).digestTermsApply(fromOpts));
  // Export: a digest-only chat passes the filter, so its digest lines must be exported (it exported nothing before).
  const xp = await require(path.join(OUT, 'export.js')).exportIndex(ix, compile('friday release', OPTS), OPTS, [], ctx0, { aborted: false }, { context: true, unique: false, statuses: xo.statuses }, () => undefined);
  check('export: a digest-only chat exports its digest lines (' + JSON.stringify(xp.text.slice(0, 120)) + ')', xp.chats === 1 && xp.text.includes(' | Digest | ') && xp.text.includes('Friday release'));
  const xt = await require(path.join(OUT, 'export.js')).exportIndex(ix, compile('digest:friday', OPTS), OPTS, [], ctx0, { aborted: false }, { context: false, unique: false, statuses: xo.statuses }, () => undefined);
  check('export: a digest: token exports the matching digest line', xt.lines >= 1 && xt.text.toLowerCase().includes('friday'));

  // Pending builds: a gathered build outlives another chat's input() (the sweep), until PENDING_MS has passed.
  const ID2 = '33333333-2222-4333-8444-555555555555';
  const chat2 = Object.assign({}, chat, { id: ID2 });
  const ixp = Object.assign({}, ix, { find: (id) => (id === ID ? chat : id === ID2 ? chat2 : undefined), tops: () => [chat, chat2], fileOf: () => FIX, subsOf: () => [], rec: (c) => (c === chat2 ? rec : ix.rec(c)) });
  let clock = 1e9;
  const bp = new DigestBuilder(ixp, new store.DigestCache(path.join(tmp, 'pend')), () => clock);
  await bp.input(ID);
  clock += 16 * 60 * 1000; // longer than the old fixed 15 minutes
  await bp.input(ID2); // runs the sweep
  check('pending: a build in flight survives the sweep of another chat', (await bp.save(ID, 'off')) !== undefined);
  await bp.input(ID);
  clock += require(path.join(OUT, 'digestBuild.js')).PENDING_MS + 1;
  await bp.input(ID2);
  check('pending: a build older than PENDING_MS is swept', (await bp.save(ID, 'off')) === undefined);
  const ai2 = require(path.join(OUT, 'digestAi.js'));
  check('pending: lifetime covers every piece, retry and queue slot', require(path.join(OUT, 'digestBuild.js')).PENDING_MS >= (ai2.MAX_PIECES + 1) * ai2.AI_TRIES * ai2.AI_TIMEOUT_MS);

  // Re-export after a title change: the old file of the same session is superseded; INDEX.md and other sessions stay.
  check('export: an old-slug file of the same session is removed', eq(md.supersededExports(['2026-10-05_old-title_11111111.md', '2026-10-05_new-title_11111111.md', 'INDEX.md', 'notes.md', '2026-10-05_other_22222222.md'], ['2026-10-05_new-title_11111111.md']), ['2026-10-05_old-title_11111111.md']));

  // Export: one file per digest of the project, plus INDEX.md.
  const ex = b.exportFor('/w/shop');
  check('export: file name and content', ex.files.length === 1 && ex.files[0].name === md.digestFileName({ first: p.first, title: chat.title, id: ID }) && ex.files[0].text.includes('## Decisions') && ex.files[0].text.includes('Dialog: Which billing period?') && ex.files[0].text.includes('(line 9 of the session file)') && ex.files[0].text.includes('Note: Session ended without a close'));
  check('export: INDEX.md links each file with its goal', ex.index.includes('](' + ex.files[0].name + ') - Ship the pricing page'));
  check('export: other projects get nothing', b.exportFor('/w/other').files.length === 0);
  check('store: a damaged file is no digest', (fs.writeFileSync(path.join(store.digestDir(tmp), '22222222-2222-4333-8444-555555555555.json'), '{bad'), store.readDigest(store.digestDir(tmp), '22222222-2222-4333-8444-555555555555') === undefined));
  check('store: an id that is not a session id names no file', store.digestFile(tmp, '../x') === undefined);
  // Store versioning: a digest file of another version, or with no version, is never read as current and is rebuilt as stale.
  const vdir = path.join(tmp, 'ver'), vfile = path.join(store.digestDir(vdir), ID + '.json');
  fs.mkdirSync(path.dirname(vfile), { recursive: true });
  const good = Object.assign({}, d);
  check('store: the written digest carries v: 1', d.v === 1 && dg.DIGEST_VERSION === 1);
  fs.writeFileSync(vfile, JSON.stringify(Object.assign({}, good, { v: 2 })));
  const bv = new DigestBuilder(Object.assign({}, ix, { tops: () => [Object.assign({}, chat, { size: d.size, mtime: d.mtime })] }), new store.DigestCache(store.digestDir(vdir)));
  check('store: another version is not parsed as current', store.readDigest(store.digestDir(vdir), ID) === undefined && bv.cache.get(ID) === undefined);
  check('store: another version is listed stale (rebuilt)', (await bv.todo())[0].state === 'stale');
  const noV = Object.assign({}, good); delete noV.v;
  fs.writeFileSync(vfile, JSON.stringify(noV));
  bv.cache.drop([ID]);
  check('store: a missing version is listed stale (rebuilt)', store.readDigest(store.digestDir(vdir), ID) === undefined && (await bv.todo())[0].state === 'stale');
  fs.writeFileSync(vfile, JSON.stringify(good));
  bv.cache.drop([ID]);
  check('store: the current version reads as fresh', (await bv.todo())[0].state === 'fresh');
  // An old digest whose decisions carry no time: repaired in place from the record, never rebuilt, and no AI call is made.
  const rdir = path.join(tmp, 'repair'), rfile = path.join(store.digestDir(rdir), ID + '.json');
  fs.mkdirSync(path.dirname(rfile), { recursive: true });
  const oldD = Object.assign({}, good, { decisions: good.decisions.map((x) => { const y = Object.assign({}, x); delete y.at; return y; }) });
  fs.writeFileSync(rfile, JSON.stringify(oldD));
  const rchat = Object.assign({}, chat, { size: d.size, mtime: d.mtime });
  // The builder has no AI path: the repair reads only the record, so "fresh and same build time" proves no rebuild (no AI call) ran.
  const rix = Object.assign({}, ix, { tops: () => [rchat], rec: (c) => ix.rec(c === rchat ? chat : c) });
  const rb = new DigestBuilder(rix, new store.DigestCache(store.digestDir(rdir)));
  const rtodo = await rb.todo();
  const fixedD = JSON.parse(fs.readFileSync(rfile, 'utf8'));
  check('repair: an old digest without times is fresh, not queued for an AI rebuild', rtodo[0].state === 'fresh' && !rtodo[0].aiMissing);
  check('repair: the file is rewritten with every decision timed from the record (' + JSON.stringify(fixedD.decisions.map((x) => x.at)) + ')', fixedD.decisions.every((x) => typeof x.at === 'number') && fixedD.decisions.find((x) => x.src === 'message').at === rec.ts[3]);
  check('repair: AI parts, size, mtime and build time are kept', fixedD.goal === oldD.goal && fixedD.size === oldD.size && fixedD.mtime === oldD.mtime && fixedD.built === oldD.built && fixedD.ai === oldD.ai);
  fs.writeFileSync(rfile, JSON.stringify(oldD));
  const rtl = await rb.timeline();
  check('repair: the timeline read repairs too', rtl[0].d.decisions.every((x) => typeof x.at === 'number') && JSON.parse(fs.readFileSync(rfile, 'utf8')).decisions.every((x) => typeof x.at === 'number'));
  return d;
}

/** The Decisions timeline: newest-first order, one heading per day, the project filter, exact quotes, file links and the empty state. */
function timelineTests() {
  const at = (day, h, m) => new Date(2026, 9, day, h, m, 0).getTime();
  const shop = { d: { id: 'aaaaaaaa-2222-4333-8444-555555555555', title: 'Pricing  page', folder: '/w/shop', start: '/w/shop', dir: '-w-shop', first: at(1, 9, 0), last: at(2, 18, 0), decisions: [
    { src: 'dialog', q: 'Which billing period?', a: 'Monthly', opts: ['Monthly', 'Yearly'], line: 3, at: at(1, 10, 2) },
    { src: 'message', a: 'Ship it on Friday.\nNot before.', i: 7, line: 9, at: at(2, 11, 1) },
  ] }, file: '/h/.claude/projects/-w-shop/aaaa.jsonl' };
  // An older digest whose decisions carry no time: they sort and group by the session's last activity.
  const blog = { d: { id: 'bbbbbbbb-2222-4333-8444-555555555555', title: 'Blog', folder: 'D:\\w\\blog', dir: '-D-w-blog', first: at(1, 8, 0), last: at(1, 12, 30), decisions: [{ src: 'message', a: 'Use Markdown files.', i: 2, line: 5 }] }, file: 'D:\\h\\blog.jsonl' };
  const empty = { d: { id: 'cccccccc-2222-4333-8444-555555555555', title: 'Docs', folder: '/w/docs', dir: '-w-docs', first: 1, last: 1, decisions: [] }, file: '/h/docs.jsonl' };
  const srcs = [blog, shop, empty];
  const all = tl.timelineDoc(srcs);
  const lines = all.text.split('\n');
  check('timeline: heading and counts (' + lines.slice(0, 2).join(' / ') + ')', lines[0] === '# Decisions timeline: All projects' && lines[1] === '3 decisions in 2 sessions, newest first.' && all.count === 3);
  const days = lines.filter((l) => l.startsWith('## '));
  check('timeline: grouped by day, newest day first, each day once (' + days.join(',') + ')', eq(days, ['## 2026-10-02', '## 2026-10-01']));
  const entries = lines.filter((l) => /^\d\d:\d\d  /.test(l));
  check('timeline: newest first across sessions (' + entries.join(' / ') + ')', eq(entries, ['11:01  shop | Pricing page | Message 7', '12:30  blog | Blog | Message 2', '10:02  shop | Pricing page | Dialog']));
  check('timeline: Dialog quotes question and answer exactly', all.text.includes('    Which billing period? → Monthly\n'));
  check('timeline: a multi-line message keeps every line', all.text.includes('    Ship it on Friday.\n    Not before.\n'));
  check('timeline: each entry ends with the session file and line', all.text.includes('    Session file: /h/.claude/projects/-w-shop/aaaa.jsonl:9') && all.text.includes('    Session file: D:\\h\\blog.jsonl:5'));
  const l0 = all.links[0];
  check('timeline: file links point at the reference text and the file line', all.links.length === 3 && lines[l0.line].slice(l0.from, l0.to) === '/h/.claude/projects/-w-shop/aaaa.jsonl:9' && l0.file === shop.file && l0.at === 9 && l0.id === shop.d.id);
  const projects = tl.timelineProjects(srcs);
  check('timeline: every project with a digest is offered, sorted (' + JSON.stringify(projects.map((p) => p.label)) + ')', eq(projects.map((p) => p.label), ['blog', 'docs', 'shop']));
  const key = projects.find((p) => p.label === 'shop').key;
  const one = tl.timelineDoc(srcs, key, 'shop');
  check('timeline: project filter keeps that project only', one.count === 2 && !one.text.includes('| Blog |') && one.text.startsWith('# Decisions timeline: shop\n'));
  check('timeline: the filter matches another spelling of the same folder', tl.timelineDoc([blog], tl.projectKey('d:\\w\\blog')).count === 1);
  const none = tl.timelineDoc(srcs, projects.find((p) => p.label === 'docs').key, 'docs');
  check('timeline: a project without decisions shows the empty state', none.count === 0 && none.text.includes('No digests of docs have decisions yet') && none.text.includes('Saropa: Build Session Digests') && none.links.length === 0);
  const zero = tl.timelineDoc([]);
  check('timeline: no digests at all shows the empty state', zero.count === 0 && zero.text.includes(tl.TIMELINE_TEXT.empty()) && tl.TIMELINE_TEXT.empty().includes('"' + require(path.join(OUT, 'stringsCommands.js')).COMMAND_STRINGS.buildTitle + '"'));
  // Damaged stored decisions (non-string answer or question, non-finite time) are skipped; the rest of the document still builds.
  const bad = { d: Object.assign({}, shop.d, { decisions: [{ src: 'message', a: 42, i: 1, line: 2, at: at(2, 9, 0) }, { src: 'dialog', q: null, a: 'x', line: 3 }, { src: 'message', a: 'ok', i: 2, line: 4, at: 'soon' }, { src: 'message', a: 'Kept.', i: 3, line: 5, at: NaN }] }), file: shop.file };
  let damaged;
  try { damaged = tl.timelineDoc([bad]); } catch (e) { damaged = e; }
  check('timeline: damaged decisions are skipped, not thrown (' + (damaged instanceof Error ? damaged.message : damaged.count) + ')', !(damaged instanceof Error) && damaged.count === 1 && damaged.text.includes('    Kept.'));
  // A lone CR is a line break for VS Code: the document must split on it so link line numbers stay right.
  const cr = tl.timelineDoc([{ d: Object.assign({}, shop.d, { decisions: [{ src: 'message', a: 'one\rtwo\r\nthree', i: 1, line: 4, at: at(2, 9, 0) }] }), file: shop.file }]);
  const crLines = cr.text.split(/\r\n|\r|\n/);
  check('timeline: a lone CR splits the quote and the link line matches', !cr.text.includes('\r') && crLines[cr.links[0].line].includes('Session file:') && crLines.includes('    two') && crLines.includes('    three'));
}

/**
 * The timeline command under a translating vscode: the quick pick, tab title and messages are translated while the
 * document it opens stays English from its heading to its tags. Runs the real out/digestRun.js with a stand-in vscode.
 */
async function timelineHostTests() {
  const seen = { picks: [], info: [], docs: [] };
  // Every translated string is wrapped in ~ ~, so a translated word inside the document is unmistakable.
  const t = (s, ...a) => '~' + s.replace(/\{(\d+)\}/g, (m, k) => String(a[k])) + '~';
  const inert = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => '' : inert), apply: () => inert, construct: () => inert });
  let choose = 0; // which quick pick item the stand-in owner takes
  const window = {
    showQuickPick: async (items, opt) => { seen.picks.push({ items, title: opt.title }); return items[choose]; },
    showInformationMessage: async (m) => { seen.info.push(m); },
    showErrorMessage: async (m) => { seen.info.push('ERROR ' + m); },
  };
  const parts = { l10n: { t }, window, extensions: { getExtension: () => undefined } };
  const vscode = new Proxy(parts, { get: (o, k) => (k in o ? o[k] : inert) });
  const load = Module._load;
  // editorView is replaced too: what it is asked to show is the document under test.
  Module._load = function (request, ...rest) {
    if (request === 'vscode') { return vscode; }
    if (request === './editorView') { return { showReadOnly: async (title, doc, gone) => { seen.docs.push({ title, text: doc.text, gone }); } }; }
    return load.call(this, request, ...rest);
  };
  let DigestService;
  try { ({ DigestService } = require(path.join(OUT, 'digestRun.js'))); } finally { Module._load = load; }
  const src = { d: { id: ID, title: 'Pricing', folder: '/w/shop', dir: '-w-shop', first: 1, last: Date.UTC(2026, 9, 1, 12), decisions: [{ src: 'dialog', q: 'Which?', a: 'Monthly', line: 3 }, { src: 'message', a: 'Ship it.', i: 7, line: 9 }, { src: 'message', a: 'Soon.', line: 11 }] }, file: '/h/a.jsonl' };
  let rows = [src];
  const svc = new DigestService({ request: async () => rows, log: (w, e) => failures.push('timeline host log: ' + w + ' ' + e) }, async () => '');
  await svc.timeline();
  const all = seen.docs[0] || { title: '', text: '', gone: '' };
  check('timeline host: the quick pick and tab title are translated', !!seen.picks[0] && seen.picks[0].items[0].label === '~All projects~' && seen.picks[0].title.startsWith('~') && all.title === '~Decisions: ~All projects~~' && all.gone.startsWith('~'));
  check('timeline host: the whole document is English (' + all.text.split('\n').slice(0, 2).join(' / ') + ')', all.text.startsWith('# Decisions timeline: All projects\n3 decisions in 1 session, newest first.\n') && !all.text.includes('~'));
  check('timeline host: tags and the file label are English', / \| Dialog\n/.test(all.text) && / \| Message 7\n/.test(all.text) && / \| Message\n/.test(all.text) && all.text.includes('    Session file: /h/a.jsonl:3'));
  // One project: its folder name heads the English document.
  choose = 1;
  await svc.timeline();
  check('timeline host: a project timeline is English too', !!seen.docs[1] && seen.docs[1].text.startsWith('# Decisions timeline: shop\n') && !seen.docs[1].text.includes('~'));
  // Nothing to show: no document, and the message is interface text, so it is translated.
  rows = [];
  await svc.timeline();
  check('timeline host: the nothing-to-show message is translated', seen.docs.length === 2 && seen.info.length === 1 && seen.info[0].startsWith('~No digests have decisions yet.'));
}

function panelTests(d) {
  const page = require(path.join(OUT, 'webview.js')).html();
  const H = createHarness({ page, name: 'digest panel', width: 400 });
  if (H.syntaxFailed) { return H.errors; }
  H.start();
  H.run("{const real=patch;patch=function(el,h){el.innerHTML=h;return real(el,h);};}", 'wrap patch');
  const list = H.els.get('list');
  const row = { file: '/x/' + ID + '.jsonl', id: ID, title: 'Pricing page', hits: 0, last: Date.now(), snippet: '', ranges: [], score: 0, project: 'shop', msgs: 5, first: 1, edited: 1, size: 10, dg: true, dgGoal: 'Ship the pricing page' };
  H.step('restore', () => H.deliver({ type: 'restore', max: 500, state: { query: '', results: [], searched: '', subs: true, when: 'any', sort: 'time' }, history: [], archOpen: false, advOpen: false }));
  H.step('sessions', () => H.deliver({ type: 'sessions', sn: 0, rows: [row], total: 1, arch: [], archTotal: 0, max: 500 }));
  H.check('row marker with the goal as its tooltip', /class="dgm"[^>]*data-a="dig"/.test(list.innerHTML) && list.innerHTML.includes('Digest: Ship the pricing page'));
  // The host's localized table replaces the English defaults; bad keys and non-string values are ignored, so a bad message cannot break the page.
  H.step('localized digest text', () => H.deliver({ type: 'digestText', text: { mark: 'Zusammenfassung', bogus: 'x', section: 42 } }));
  H.check('digest text: the localized marker label shows; a non-string value keeps the English', list.innerHTML.includes('Zusammenfassung: Ship the pricing page') && !list.innerHTML.includes('Digest: Ship'));
  H.step('restore English digest text', () => H.deliver({ type: 'digestText', text: { mark: 'Digest' } }));
  H.step('open card', () => H.run('openCard(' + JSON.stringify(ID) + ');rerender();', 'open card'));
  H.step('expanded', () => H.deliver({ type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: { d, stale: true } }));
  const html = list.innerHTML;
  H.check('Digest section above the other card sections', html.includes('data-sec="dig:' + ID + '"') && html.indexOf('data-sec="dig:') < html.indexOf('data-sec="git:'));
  H.step('dialog drift note', () => H.deliver({ type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: { d: Object.assign({}, d, { dialogUnread: true }), stale: false } }));
  H.check('Digest section shows "Dialog answers could not be read"', list.innerHTML.includes('Dialog answers could not be read'));
  H.step('expanded again', () => H.deliver({ type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: { d, stale: true } }));
  H.check('Digest section parts', ['Goal', 'Decisions (4)', 'Files changed (2)', 'References (', 'Left open', 'Friday release', '>Dialog<', '>Message<', 'data-a="dgmsg" data-i="3"', 'This session changed after the digest was built', 'Session ended without a close', 'Rebuild digest'].every((x) => html.includes(x)));
  // The size-cap warning: part names read in English by default, follow the host table, and an unknown name shows as stored.
  const capped = { type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: { d: Object.assign({}, d, { capTrimmed: ['open', 'references', 'newer part'] }), stale: false } };
  H.step('capped digest', () => H.deliver(capped));
  H.check('size-cap warning names the parts in English by default', list.innerHTML.includes('(left open, references, newer part)'));
  H.step('translated part names', () => H.deliver({ type: 'digestText', text: { capOpen: 'offen', capRefs: 'Verweise' } }));
  H.check('size-cap warning names the parts in the display language', list.innerHTML.includes('(offen, Verweise, newer part)'));
  H.step('restore English part names', () => H.deliver({ type: 'digestText', text: { capOpen: 'left open', capRefs: 'references' } }));
  H.step('expanded after the cap case', () => H.deliver({ type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: { d, stale: true } }));
  H.check('no raw hex colors in the digest CSS', !/#[0-9a-fA-F]{3,8}\b/.test(require(path.join(OUT, 'webviewDigest.js')).DIGEST_CSS));
  H.step('no digest yet', () => H.deliver({ type: 'expanded', id: ID, offset: 0, lite: false, items: [], total: 0, files: [], commands: [], git: { prs: [], commits: [], moreCommits: 0 }, digest: null }));
  H.check('no digest: a Build button', list.innerHTML.includes('No digest yet') && list.innerHTML.includes('data-a="dgbuild"'));
  H.step('build click', () => H.run("digClick('dgbuild'," + JSON.stringify(ID) + ",{dataset:{}});", 'build click'));
  H.check('build click posts digestBuild and shows busy', H.posted.some((m) => m.type === 'digestBuild' && m.id === ID) && list.innerHTML.includes('Building...'));
  H.step('digest built', () => { H.deliver({ type: 'digestState', id: ID, state: 'done' }); H.deliver({ type: 'digestChanged', id: ID, goal: 'New goal' }); });
  H.check('digestChanged reloads the open card', H.posted.filter((m) => m.type === 'expand' && m.id === ID && !m.lite).length >= 2);
  H.step('digest hit row', () => H.deliver({ type: 'results', sn: 0, results: [Object.assign({}, row, { hits: 1, snippet: 'Friday release', ranges: [[0, 6]], snipDig: true })], searched: '' }));
  H.check('digest-only hit: labeled snippet that opens the Digest section', /class="s dgsn" data-a="dig"/.test(list.innerHTML) && list.innerHTML.includes('<b class="dgl">Digest</b>'));
  return [...new Set(H.errors)];
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-digest-'));
  try {
    refsTests();
    await fileTests();
    staleTests();
    driftTests();
    capTests();
    nameTests();
    queryTests();
    gateTests();
    await aiTests();
    timelineTests();
    await timelineHostTests();
    const d = await buildTests(tmp);
    for (const e of panelTests(d)) { failures.push('panel: ' + e); }
  } catch (e) { failures.push('threw: ' + (e && e.stack || e)); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (failures.length) { console.error('Digest check FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
  console.log('Digest check passed.');
})();
