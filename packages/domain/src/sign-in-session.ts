import { z } from "zod";

/**
 * (Track 155) The dashboard's Sign-ins tab: the candidate signs in themselves,
 * in the agent's own browser streamed to the tab, at a host whose apply page
 * offered only sign-in choices. Only the candidate's own clicks, keys, and
 * text are relayed (the CAPTCHA tab's input schemas bound them). Pure: no I/O.
 */

/** A host name as the tab sends it: lower-case labels, at least one dot, no port, no path. */
export const SIGN_IN_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** The `browser_sessions` row of one sign-in-choices host (migration 0039). */
export const SIGN_IN_SITE_KEY = /^signin:[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** The `browser_sessions` site key for a sign-in-choices host; throws when the host is not a plain host name. */
export function signInSiteKey(host: string): string {
  const key = `signin:${host.toLowerCase()}`;
  if (!SIGN_IN_SITE_KEY.test(key)) throw new Error(`Not a sign-in host: ${host.slice(0, 100)}`);
  return key;
}

/** A sign-in session's phases, in order; "open" streams the page to the tab. */
export const SIGN_IN_PHASES = ["waiting-for-lock", "open", "finished"] as const;
export type SignInPhase = (typeof SIGN_IN_PHASES)[number];

export const signInSessionStartSchema = z.object({ host: z.string().max(253).regex(SIGN_IN_HOST) }).strict();
export const signInSessionCloseSchema = z.object({ session: z.string().uuid() }).strict();
