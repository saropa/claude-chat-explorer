/**
 * The rating prompt: counts distinct chats resumed successfully and, once there has been real use of the extension, asks for
 * a store rating.
 * No vscode import, so scripts/checks/check_rate.js can drive it; the host (ratePromptUi.ts) passes the state, the toast, the
 * browser opener, the clipboard and vscode.l10n.t in. This file is the one place the URLs, state keys, thresholds and wording live.
 */

// Identity of the published extension; every store and issue address below is built from these two, so they cannot disagree.
const PUBLISHER = 'saropa';
const EXTENSION_NAME = 'claude-chat-explorer';

const MARKETPLACE_LISTING_URL = `https://marketplace.visualstudio.com/items?itemName=${PUBLISHER}.${EXTENSION_NAME}`;

/** The four addresses the prompt uses. `listing` and `issues` are the inline links; the other two belong to the rate buttons. */
export const RATE_URLS = {
  // The plain listing page, deliberately not the review tab: this link is for looking, the buttons are for rating.
  listing: MARKETPLACE_LISTING_URL,
  marketplaceReview: `${MARKETPLACE_LISTING_URL}&ssr=false#review-details`,
  openVsxReview: `https://open-vsx.org/extension/${PUBLISHER}/${EXTENSION_NAME}/reviews`,
  issues: `https://github.com/${PUBLISHER}/${EXTENSION_NAME}/issues`,
} as const;

/** globalState keys, shared by every window of the profile. */
export const RATE_KEYS = {
  dismissed: 'saropaChats.rate.dismissed',
  useCount: 'saropaChats.rate.useCount',
  deferred: 'saropaChats.rate.deferred',
  seen: 'saropaChats.rate.seen',
} as const;

/**
 * How many counted chat ids are remembered, oldest dropped first. The cap keeps the stored value small; the price is that a
 * chat dropped from the list counts once more when resumed again, which can only bring a prompt slightly earlier.
 */
export const RATE_SEEN_CAP = 500;

// The first prompt waits for the 2nd distinct chat, so the user has already seen the feature work.
const FIRST_PROMPT_USES = 2;
// Each "Not now" (or closed toast) pushes the next prompt this many uses further out.
const DEFERRAL_USES = 10;

/**
 * English source text, passed through vscode.l10n.t by the host. The URLs are placeholders so a translation cannot alter them.
 * The apostrophe in "Don’t" is the typographic one (U+2019) and must stay that way.
 */
export const RATE_STRINGS = {
  message: 'Finding Saropa Chats helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts! If it could be more helpful, please raise an issue report. [View the store page]({url}) · [Report an issue]({issuesUrl})',
  marketplace: 'Rate on Marketplace',
  openVsx: 'Rate on Open VSX',
  notNow: 'Not now',
  never: 'Don’t ask again',
  openFailed: 'The review page could not be opened.',
  copyLink: 'Copy link',
  linkCopied: 'Review link copied.',
} as const;

/** The use count at which the prompt is due after this many deferrals. */
function threshold(deferrals: number): number {
  return FIRST_PROMPT_USES + deferrals * DEFERRAL_USES;
}

/** True when the number of successful uses has reached the threshold for this many earlier deferrals. */
export function isPromptDue(useCount: number, deferrals: number): boolean {
  return useCount >= threshold(deferrals);
}

/** The slice of vscode.Memento the prompt needs. */
export interface RateState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** Everything the prompt needs from the host. */
export interface RateDeps {
  state: RateState;
  /** False when the use cannot have succeeded (the agent extension is not there), so it is not counted. */
  canCount: () => boolean;
  /** Translate an English source string, filling its named placeholders. */
  tr: (message: string, args?: Record<string, string>) => string;
  /** Show the toast; resolves the clicked button's label, or undefined when it is closed without a choice. */
  show: (message: string, ...buttons: string[]) => PromiseLike<string | undefined>;
  /** Open an address in the browser; resolves false when it was not opened. */
  open: (url: string) => PromiseLike<boolean>;
  /** Put text on the clipboard. */
  copy: (text: string) => PromiseLike<void>;
  log: (message: string) => void;
}

/** A stored counter; anything but a finite number reads as 0, so a damaged value cannot be concatenated or block the prompt. */
function counter(state: RateState, key: string): number {
  const v = state.get<unknown>(key);
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** The ids already counted. A stored value of the wrong shape reads as none; entries that are not strings are dropped. */
function seenIds(state: RateState): string[] {
  const v = state.get<unknown>(RATE_KEYS.seen);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Say that the page did not open and offer its address, which is otherwise only in the log. */
async function offerLink(d: RateDeps, url: string): Promise<void> {
  const copyLink = d.tr(RATE_STRINGS.copyLink);
  // Closed without the button: nothing to do, the address stays in the log.
  if (await d.show(d.tr(RATE_STRINGS.openFailed), copyLink) !== copyLink) { return; }
  await d.copy(url);
  // Copying has no visible effect of its own, so it is confirmed.
  await d.show(d.tr(RATE_STRINGS.linkCopied));
}

/** Open a review page. When that fails the address is logged and offered for copying, so it can still be visited by hand. */
async function openReview(d: RateDeps, url: string): Promise<void> {
  try {
    if (await d.open(url)) { return; }
    d.log('rating prompt: the browser did not open ' + url);
  } catch (e) {
    d.log('rating prompt: the browser did not open ' + url + ': ' + String(e));
  }
  // Reached only after a failure: success returned above.
  await offerLink(d, url);
}

/** Count the chat if it is new and, when due, show the toast and record the answer. */
async function countAndPrompt(d: RateDeps, id: string): Promise<void> {
  // A permanent answer ends everything, including the counting.
  if (d.state.get<boolean>(RATE_KEYS.dismissed)) { return; }
  if (!d.canCount()) { return; }
  // Reopening a chat that already counted is not new use.
  const seen = seenIds(d.state);
  if (seen.includes(id)) { return; }

  // The id is written before the count: if only the first write lands, one use is lost rather than counted twice.
  await d.state.update(RATE_KEYS.seen, [...seen, id].slice(-RATE_SEEN_CAP));
  const useCount = counter(d.state, RATE_KEYS.useCount) + 1;
  await d.state.update(RATE_KEYS.useCount, useCount);
  const deferrals = counter(d.state, RATE_KEYS.deferred);
  if (!isPromptDue(useCount, deferrals)) { return; }

  // The labels are translated once and reused, because the answer comes back as the label text.
  const marketplace = d.tr(RATE_STRINGS.marketplace);
  const openVsx = d.tr(RATE_STRINGS.openVsx);
  const notNow = d.tr(RATE_STRINGS.notNow);
  const never = d.tr(RATE_STRINGS.never);
  const choice = await d.show(d.tr(RATE_STRINGS.message, { url: RATE_URLS.listing, issuesUrl: RATE_URLS.issues }),
    marketplace, openVsx, notNow, never);

  // "Not now" and closing the toast mean the same thing: ask again later.
  if (choice !== marketplace && choice !== openVsx && choice !== never) {
    // Another window answered for good while this toast sat unanswered: nothing is written once dismissed.
    if (d.state.get<boolean>(RATE_KEYS.dismissed)) { return; }
    // Another window deferred further while this toast sat unanswered: its newer record must not be wound back.
    if (counter(d.state, RATE_KEYS.deferred) > deferrals + 1) { return; }
    // The count can have run past its threshold (a toast left unanswered across reloads keeps counting). Winding it back to the
    // threshold that was just answered makes the next prompt exactly DEFERRAL_USES uses away. Written first: if only this write
    // lands, the next use merely asks again, whereas the deferral alone would shorten the gap.
    await d.state.update(RATE_KEYS.useCount, threshold(deferrals));
    await d.state.update(RATE_KEYS.deferred, deferrals + 1);
    return;
  }
  // Stored before the browser opens, so a failing open can never lead to the user being asked again.
  await d.state.update(RATE_KEYS.dismissed, true);
  // "Don’t ask again" opens nothing.
  if (choice === marketplace) { await openReview(d, RATE_URLS.marketplaceReview); }
  else if (choice === openVsx) { await openReview(d, RATE_URLS.openVsxReview); }
}

/**
 * Build the "this chat was resumed" handler for one window. The returned promise never rejects: the caller does not await it, and a
 * broken prompt must not touch the resume that triggered it.
 */
export function createRatePrompt(d: RateDeps): (id: string) => Promise<void> {
  // True while one use is being counted or its toast is unanswered. The stored answer is only written once the toast resolves, so
  // without this a further use would stack a second toast. Uses that arrive meanwhile are neither counted nor remembered, which
  // also keeps "Not now" meaning the 10th new chat after the answer.
  let promptOpen = false;
  return async (id) => {
    if (promptOpen) { return; }
    // Set before the first await, so two uses in the same tick cannot both pass the check.
    promptOpen = true;
    try {
      await countAndPrompt(d, id);
    } catch (e) {
      d.log('rating prompt failed: ' + String(e));
    } finally {
      // Released even after a failure, or one error would silence the prompt until the window reloads.
      promptOpen = false;
    }
  };
}
