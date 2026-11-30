import type { Frame, Page } from "playwright-core";

import { findCaptchaTokenIn, type VisibleChallenge } from "./challenge";

/** Track 114: how adapters read challenges; inside a dashboard CAPTCHA session (withChallengeHandoff) a widget whose token control holds a value counts as gone. */
export type CandidateReads = { solvedWidgetsClear: boolean };

export function createCandidateReads(): CandidateReads {
  return { solvedWidgetsClear: false };
}

/**
 * `seen`, unless reads.solvedWidgetsClear and `seen` is a widget (not a
 * whole-page check) whose token control in the same document (scope) holds a
 * value. The caller has installed the name shim in `scope`.
 */
export async function stillUnsolved(scope: Page | Frame, seen: VisibleChallenge | null, reads: CandidateReads): Promise<VisibleChallenge | null> {
  if (!seen || !reads.solvedWidgetsClear || seen.kind === "challenge-page") return seen;
  const solved = await scope.evaluate(findCaptchaTokenIn).catch(() => false);
  return solved ? null : seen;
}
