import type {
  CandidateResubmitState, CandidateSurface, ChallengeHandoff, HandoffOutcome, HandoffRequest, ScreenFrame, VisibleChallenge
} from "@internship-agent/browser";
import { CAPTCHA_KEYS, pointInCaptchaBoxes, scaleCaptchaPoint, type CaptchaInput } from "@internship-agent/domain";

/**
 * Track 113: the controller between a run that met a CAPTCHA and the
 * candidate solving it in the dashboard (no database; captcha-session.ts
 * drives it, the browser fixture tests it). While the candidate has the page
 * the run waits in `solve`; the page is streamed as frames kept in memory
 * only (the latest one); `relay` is the only path to the page's input, and it
 * passes only events the candidate sent, checked one by one. Nothing here
 * ever clicks, types, or otherwise acts on a challenge by itself.
 */
export type HandoffControllerOptions = {
  /** How long a turn waits without the candidate's input before it gives up (default 10 minutes). */
  idleMs?: number;
  /** How often the page is read for the challenge (default 1 s). */
  pollMs?: number;
  /** Consecutive reads without the challenge that count as cleared (default 2). */
  clearedReads?: number;
  maxInputsPerSecond?: number;
  now?: () => number;
  onCleared?(detail: string, byCandidate: boolean): void;
  onEnded?(outcome: "timed-out" | "cancelled", detail: string): void;
};

export type CaptchaInputResult = { accepted: number; refused: Array<{ index: number; reason: string }> };
export type CaptchaFrame = { seq: number; jpeg: Buffer; width: number; height: number };

export type HandoffController = ChallengeHandoff & {
  phase(): "running" | "challenge" | "watching";
  challenge(): VisibleChallenge | null;
  afterSubmitClick(): boolean;
  /**
   * Track 116: who clicks Submit after the candidate's solve of a CAPTCHA shown after the submit click: "deciding" until
   * the run decided; null when the candidate solved none.
   */
  resubmit(): CandidateResubmitState | "deciding" | null;
  /** When the current turn gives up without input (epoch ms), while the candidate has the challenge; null otherwise. */
  idleDeadline(): number | null;
  frame(): CaptchaFrame | null;
  waitForFrame(after: number, waitMs: number): Promise<CaptchaFrame | null>;
  relay(events: CaptchaInput[]): Promise<CaptchaInputResult>;
  cancel(): void;
  endWatching(): Promise<void>;
  close(): Promise<void>;
};

export const REFUSED_AGENT_HAS_PAGE = "the agent has the page now";
export const REFUSED_NO_FRAME = "no picture of the page yet";
export const REFUSED_TOO_MANY = "too many inputs";
export const REFUSED_OUTSIDE = "outside the CAPTCHA";
export const REFUSED_NO_REGION = "the CAPTCHA's box was not found on the page";
export const REFUSED_NO_PRESS = "no press to release";
export const REFUSED_TYPING = "typing is not relayed for this CAPTCHA";
export const REFUSED_PAGE_ERROR = "the page did not take the input";

const WIDGET_KINDS = new Set(["recaptcha", "hcaptcha", "turnstile"]);

export function createHandoffController(options: HandoffControllerOptions = {}): HandoffController {
  const idleMs = options.idleMs ?? 600_000;
  const pollMs = options.pollMs ?? 1_000;
  const clearedReads = Math.max(1, options.clearedReads ?? 2);
  const maxInputs = options.maxInputsPerSecond ?? 120;
  const now = options.now ?? (() => Date.now());

  let phase: "running" | "challenge" | "watching" = "running";
  let challenge: VisibleChallenge | null = null;
  let afterClick = false;
  let idleDeadline: number | null = null;
  let ended: "timed-out" | "cancelled" | null = null;
  let cancelled = false;
  let turns = 0;
  let solvedAfterClick = 0;
  let resubmit: CandidateResubmitState | "deciding" | null = null;
  let surface: CandidateSurface | null = null;
  let latest: CaptchaFrame | null = null;
  let seq = 0;
  let waiters: Array<() => void> = [];
  let pressed = false;
  let inputsThisTurn = 0;
  let recent: number[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  let wake: (() => void) | null = null;

  const notify = (): void => {
    const current = waiters;
    waiters = [];
    for (const resolve of current) resolve();
  };
  const onFrame = (frame: ScreenFrame): void => {
    seq += 1;
    latest = { seq, jpeg: frame.jpeg, width: frame.width, height: frame.height };
    notify();
  };
  const stopFrames = async (): Promise<void> => {
    if (surface) await surface.stopFrames().catch(() => undefined);
  };
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => {
    const timer = setTimeout(() => { wake = null; resolve(); }, ms);
    wake = () => { clearTimeout(timer); wake = null; resolve(); };
  });
  const live = (): boolean => phase === "challenge" || phase === "watching";
  const active = (): void => {
    idleDeadline = now() + idleMs;
    inputsThisTurn += 1;
  };

  const endTurn = async (outcome: "timed-out" | "cancelled", detail: string): Promise<HandoffOutcome> => {
    ended = outcome;
    phase = "running";
    pressed = false;
    idleDeadline = null;
    await stopFrames();
    options.onEnded?.(outcome, detail);
    return outcome;
  };

  const solve = async (request: HandoffRequest): Promise<HandoffOutcome> => {
    // One wait per session: after a turn timed out or was cancelled, the hold stays as it is.
    if (ended) return ended;
    if (cancelled) return endTurn("cancelled", request.challenge.detail);
    challenge = request.challenge;
    afterClick = request.afterSubmitClick;
    try {
      const next = await request.surface();
      if (next !== surface) {
        await stopFrames();
        surface = next;
        latest = null;
      }
      await surface.startFrames(onFrame);
    } catch {
      return endTurn("cancelled", request.challenge.detail);
    }
    phase = "challenge";
    idleDeadline = now() + idleMs;
    inputsThisTurn = 0;
    pressed = false;
    let gone = 0;
    for (;;) {
      if (cancelled) return endTurn("cancelled", request.challenge.detail);
      if (idleDeadline !== null && now() >= idleDeadline) return endTurn("timed-out", request.challenge.detail);
      await sleep(pollMs);
      if (cancelled) continue;
      // An unreadable page counts as still showing the challenge.
      const shown = await request.stillShown().catch(() => request.challenge);
      gone = shown ? 0 : gone + 1;
      if (gone >= clearedReads) break;
    }
    turns += 1;
    pressed = false;
    idleDeadline = null;
    options.onCleared?.(request.challenge.detail, inputsThisTurn > 0);
    if (afterClick && inputsThisTurn > 0) {
      // Track 116: the run decides who clicks Submit next; the status line waits for that decision.
      solvedAfterClick += 1;
      resubmit = "deciding";
    }
    if (afterClick) {
      // The agent's submit click came first: the stream stays live while the run reads the site's answer.
      phase = "watching";
    } else {
      phase = "running";
      await stopFrames();
    }
    return "cleared";
  };

  const relayOne = async (event: CaptchaInput): Promise<string | null> => {
    if (!live()) return REFUSED_AGENT_HAS_PAGE;
    const frame = latest;
    const target = surface;
    if (!frame || !target) return REFUSED_NO_FRAME;
    const at = now();
    recent = recent.filter((time) => time > at - 1_000);
    if (recent.length >= maxInputs) return REFUSED_TOO_MANY;
    recent.push(at);
    try {
      if (event.type === "pointer") {
        const point = scaleCaptchaPoint(event, frame);
        if (event.action === "down") {
          if (phase === "challenge" && challenge && WIDGET_KINDS.has(challenge.kind)) {
            const regions = await target.challengeRegions().catch(() => []);
            if (regions.length === 0) return REFUSED_NO_REGION;
            if (!pointInCaptchaBoxes(point, regions, 8)) return REFUSED_OUTSIDE;
          }
          if (!live()) return REFUSED_AGENT_HAS_PAGE;
          await target.dispatch({ kind: "mouse", type: "mousePressed", x: point.x, y: point.y, buttons: 1 });
          pressed = true;
          active();
          // The candidate's own click after the agent's submit click moves the submit on: the run's wait restarts.
          if (phase === "watching") turns += 1;
          return null;
        }
        if (event.action === "up") {
          if (!pressed) return REFUSED_NO_PRESS;
          if (!live()) return REFUSED_AGENT_HAS_PAGE;
          pressed = false;
          await target.dispatch({ kind: "mouse", type: "mouseReleased", x: point.x, y: point.y, buttons: 0 });
          return null;
        }
        if (!live()) return REFUSED_AGENT_HAS_PAGE;
        await target.dispatch({ kind: "mouse", type: "mouseMoved", x: point.x, y: point.y, buttons: pressed ? 1 : 0 });
        return null;
      }
      if (event.type === "wheel") {
        const point = scaleCaptchaPoint(event, frame);
        if (!live()) return REFUSED_AGENT_HAS_PAGE;
        await target.dispatch({ kind: "wheel", x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY });
        active();
        return null;
      }
      // Keys and text reach only a whole-page check (a DataDome or human-verification page), never a widget or the form.
      if (phase !== "challenge" || challenge?.kind !== "challenge-page") return REFUSED_TYPING;
      if (event.type === "key") {
        const entry = CAPTCHA_KEYS[event.key];
        if (!entry) return REFUSED_TYPING;
        const down = event.action === "down";
        await target.dispatch({
          kind: "key", type: down ? (entry.text ? "keyDown" : "rawKeyDown") : "keyUp", key: event.key, code: entry.code, keyCode: entry.keyCode,
          ...(down && entry.text ? { text: entry.text } : {})
        });
        active();
        return null;
      }
      await target.dispatch({ kind: "text", text: event.text });
      active();
      return null;
    } catch {
      return REFUSED_PAGE_ERROR;
    }
  };

  return {
    solve,
    turns: () => turns,
    solvedAfterClick: () => solvedAfterClick,
    noteResubmit: (state) => {
      resubmit = state;
    },
    resubmit: () => resubmit,
    phase: () => phase,
    challenge: () => challenge,
    afterSubmitClick: () => afterClick,
    idleDeadline: () => (phase === "challenge" ? idleDeadline : null),
    frame: () => latest,
    waitForFrame: async (after, waitMs) => {
      if (latest && latest.seq > after) return latest;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((entry) => entry !== done);
          resolve();
        }, Math.max(0, waitMs));
        const done = () => { clearTimeout(timer); resolve(); };
        waiters.push(done);
      });
      return latest && latest.seq > after ? latest : null;
    },
    relay: (events) => {
      const run = chain.then(async () => {
        const result: CaptchaInputResult = { accepted: 0, refused: [] };
        for (const [index, event] of events.entries()) {
          const reason = await relayOne(event);
          if (reason === null) result.accepted += 1;
          else result.refused.push({ index, reason });
        }
        return result;
      });
      chain = run.catch(() => undefined);
      return run;
    },
    cancel: () => {
      cancelled = true;
      wake?.();
    },
    endWatching: async () => {
      if (phase !== "watching") return;
      phase = "running";
      pressed = false;
      await stopFrames();
    },
    close: async () => {
      phase = "running";
      await stopFrames();
      if (surface) await surface.close().catch(() => undefined);
      surface = null;
      latest = null;
      notify();
    }
  };
}
