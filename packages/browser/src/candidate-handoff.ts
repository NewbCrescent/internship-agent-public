import type { CandidateSurface } from "./candidate-surface";
import type { VisibleChallenge } from "./challenge";
import type { BrowserPage, CandidateResubmitState } from "./handshake-executor";
import { runTraceOf } from "./run-trace";

/**
 * Track 113: a page whose visible challenge is handed to the candidate (the
 * dashboard's CAPTCHAs tab) instead of holding the run. The agent never
 * solves, clicks, or automates any part of a challenge: while the candidate
 * has the page, automation waits, and the run trace records nothing. When
 * the challenge is gone the run reads the page again and continues exactly
 * as it would with no challenge; a turn that timed out or was cancelled
 * returns the challenge, so the existing hold paths run unchanged.
 * Track 114 adds handOffChallenge, which hands over a challenge seen by an adapter's own read (iCIMS's content frame, Oracle's and Jobvite's steps).
 */
export type HandoffOutcome = "cleared" | "timed-out" | "cancelled";

export type HandoffRequest = {
  challenge: VisibleChallenge;
  /** The challenge as the page shows it now; null when it is gone (a widget whose token control holds a value counts as gone). */
  stillShown(): Promise<VisibleChallenge | null>;
  surface(): Promise<CandidateSurface>;
  /** Whether the agent's submit click came before this challenge. */
  afterSubmitClick: boolean;
};

export type ChallengeHandoff = {
  solve(request: HandoffRequest): Promise<HandoffOutcome>;
  turns(): number;
  /** Track 116: how many challenges shown after the agent's submit click the candidate's own input cleared. */
  solvedAfterClick?(): number;
  /** Track 116: what the run does after such a solve (the agent's one Submit click, or the candidate's), for the tab's status line. */
  noteResubmit?(state: CandidateResubmitState): void;
};

/** Mutates and returns the same adapter object, so `runTraceOf(page)` (keyed by the adapter) still finds its trace. */
export function withChallengeHandoff<T extends BrowserPage>(page: T, handoff: ChallengeHandoff): T {
  if (!page.visibleChallenge || !page.candidateSurface) return page;
  const raw = page.visibleChallenge.bind(page);
  const tokenPresent = page.captchaTokenPresent?.bind(page);
  const openSurface = page.candidateSurface.bind(page);
  page.useCandidateReads?.();
  const read = async (): Promise<VisibleChallenge | null> => {
    const seen = await raw();
    if (!seen) return null;
    // A solved widget stays visible; the token its own script fills (never the agent) says it was solved.
    if (seen.kind !== "challenge-page" && tokenPresent && (await tokenPresent().catch(() => false))) return null;
    return seen;
  };
  let surface: Promise<CandidateSurface> | null = null;
  const lazySurface = (): Promise<CandidateSurface> => {
    surface ??= openSurface();
    return surface;
  };
  let clicked = false;
  const handOver = async (seen: VisibleChallenge, reader: () => Promise<VisibleChallenge | null>): Promise<HandoffOutcome> => {
    const solve = () => handoff.solve({ challenge: seen, stillShown: reader, surface: lazySurface, afterSubmitClick: clicked });
    const trace = runTraceOf(page);
    return trace ? trace.untraced(solve, { resume: true }) : solve();
  };

  page.visibleChallenge = async () => {
    const seen = await read();
    if (!seen) return null;
    const outcome = await handOver(seen, read).catch((): HandoffOutcome => "cancelled");
    return outcome === "cleared" ? read() : seen;
  };
  page.handOffChallenge = async (custom) => {
    const reader = custom ?? read;
    const seen = await reader().catch(() => null);
    if (!seen) return "none";
    return handOver(seen, reader).catch((): HandoffOutcome => "cancelled");
  };
  const clickSubmit = page.clickSubmit.bind(page);
  page.clickSubmit = async () => {
    // Counted before the click: a click that throws may still have reached the page.
    clicked = true;
    await clickSubmit();
  };
  page.candidateTurns = () => handoff.turns();
  if (handoff.solvedAfterClick) page.candidateSolvedAfterClick = () => handoff.solvedAfterClick!();
  page.noteCandidateResubmit = (state) => handoff.noteResubmit?.(state);
  page.handOffPageCheck = async () => {
    // Only a whole-page check is handed over on opening; widgets wait for the run's own reads.
    const seen = await read().catch(() => null);
    if (seen?.kind === "challenge-page") await page.visibleChallenge!();
  };
  const close = page.close.bind(page);
  page.close = async () => {
    if (surface) {
      const opened = surface;
      surface = null;
      await opened.then((value) => value.close()).catch(() => undefined);
    }
    await close();
  };
  return page;
}
