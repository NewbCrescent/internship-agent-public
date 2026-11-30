import { z } from "zod";

/**
 * (Track 113) The dashboard's CAPTCHAs tab: the candidate solves a CAPTCHA in
 * the agent's own browser, streamed to the tab, and the agent continues. Only
 * the candidate's own pointer, wheel, and key input is relayed to the page;
 * these schemas bound what the tab may send. Pure: no I/O.
 */

/** Where a CAPTCHA held the application: after the submit click, on the form, in place of the page, on a step before the form (Oracle's email step, Jobvite's data-consent step), or on a site's account step. */
export const CAPTCHA_HOLD_KINDS = ["after-submit", "on-form", "page", "step", "account"] as const;
export type CaptchaHoldKind = (typeof CAPTCHA_HOLD_KINDS)[number];

/** A session's phases, in order; "challenge" and "watching" stream the page to the tab. */
export const CAPTCHA_PHASES = ["waiting-for-lock", "preparing", "running", "challenge", "watching", "finished"] as const;
export type CaptchaPhase = (typeof CAPTCHA_PHASES)[number];

/** The only named keys the tab relays (Chrome DevTools Protocol key codes); printable characters go as text. */
export const CAPTCHA_KEYS: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Backspace: { code: "Backspace", keyCode: 8 },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  Delete: { code: "Delete", keyCode: 46 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 }
};

const fraction = z.number().min(0).max(1);
const wheelDelta = z.number().min(-2000).max(2000);

/** One input event from the tab; coordinates are fractions of the shown picture (0..1), left button only. */
export const captchaInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pointer"), action: z.enum(["down", "up", "move"]), x: fraction, y: fraction }).strict(),
  z.object({ type: z.literal("wheel"), x: fraction, y: fraction, deltaX: wheelDelta, deltaY: wheelDelta }).strict(),
  z.object({ type: z.literal("key"), action: z.enum(["down", "up"]), key: z.enum(Object.keys(CAPTCHA_KEYS) as [string, ...string[]]) }).strict(),
  z.object({ type: z.literal("text"), text: z.string().min(1).max(64) }).strict()
]);

export type CaptchaInput = z.infer<typeof captchaInputSchema>;

export const captchaInputRequestSchema = z.object({ session: z.string().uuid(), events: z.array(captchaInputSchema).min(1).max(20) }).strict();
export const captchaSessionStartSchema = z.object({ jobId: z.string().uuid() }).strict();
export const captchaSessionCancelSchema = z.object({ session: z.string().uuid() }).strict();

/** A fraction of the picture as page coordinates (CSS pixels of the viewport), rounded and kept inside the frame. */
export function scaleCaptchaPoint(point: { x: number; y: number }, frame: { width: number; height: number }): { x: number; y: number } {
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), Math.max(max, 0));
  return { x: clamp(Math.round(point.x * frame.width), frame.width - 1), y: clamp(Math.round(point.y * frame.height), frame.height - 1) };
}

export type CaptchaBox = { x: number; y: number; width: number; height: number };

/** Whether a page point falls inside any box, widened by `margin` pixels on every side. */
export function pointInCaptchaBoxes(point: { x: number; y: number }, boxes: ReadonlyArray<CaptchaBox>, margin = 8): boolean {
  return boxes.some((box) => point.x >= box.x - margin && point.x <= box.x + box.width + margin
    && point.y >= box.y - margin && point.y <= box.y + box.height + margin);
}

/** The exact host names INTERNSHIP_AGENT_DASHBOARD_ORIGINS allows (the same rule as apps/dashboard/next.config.ts); never wildcards. */
export function dashboardAllowedHosts(env: Record<string, string | undefined>): string[] {
  return (env.INTERNSHIP_AGENT_DASHBOARD_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(value));
}

/**
 * Whether a request to a CAPTCHA session endpoint comes from the dashboard
 * itself: a browser's cross-site fetch is refused; a request without an
 * Origin passes only for GET and HEAD; otherwise the Origin's host must be the
 * request's own host (or the proxy's forwarded host), or its host name one of
 * the allowed tailnet hosts.
 */
export function captchaRequestAllowed(
  input: { method: string; origin: string | null; host: string | null; forwardedHost: string | null; fetchSite: string | null },
  allowedHosts: ReadonlyArray<string>
): boolean {
  if (input.fetchSite !== null && input.fetchSite !== "same-origin") return false;
  const method = input.method.toUpperCase();
  if (input.origin === null) return method === "GET" || method === "HEAD";
  let origin: URL;
  try {
    origin = new URL(input.origin);
  } catch {
    return false;
  }
  if (origin.protocol !== "http:" && origin.protocol !== "https:") return false;
  const originHost = origin.host.toLowerCase();
  const host = input.host?.trim().toLowerCase() ?? "";
  const forwarded = input.forwardedHost?.split(",")[0]?.trim().toLowerCase() ?? "";
  if ((host && originHost === host) || (forwarded && originHost === forwarded)) return true;
  return allowedHosts.includes(origin.hostname.toLowerCase());
}
