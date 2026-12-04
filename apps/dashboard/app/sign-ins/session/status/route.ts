import { currentSignInSession } from "@internship-agent/agent";
import { requestAllowed } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** (Track 155) The sign-in session's view for the tab: phase, message, what the page shows, outcome; never a frame, cookie, page text, or input. */
export function GET(request: Request): Response {
  if (!requestAllowed(request)) return new Response(null, { status: 403, headers: NO_STORE });
  return Response.json({ session: currentSignInSession() }, { headers: NO_STORE });
}
