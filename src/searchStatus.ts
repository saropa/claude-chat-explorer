/**
 * Status codes of a sidebar search that ended without results, shared by the host (which posts and saves them in `searched`)
 * and the page script (which is injected with this object). They are compared, never shown as they are: the page translates
 * the sentence for each code where it draws it. The values are saved in workspace state, so changing one strands saved states.
 */
import { ERROR_STRINGS } from './stringsErrors';

export const SEARCH_STATUS = {
  /** The search ran to the end and matched nothing. */
  noMatches: 'No matches',
  /** The worker reported an error, died, or could not be reached. */
  failed: 'Search failed',
  /** The worker stalled and was restarted. Same text as the error table, so the page can translate it with msgKnown. */
  timedOut: ERROR_STRINGS.searchTimedOut,
} as const;
