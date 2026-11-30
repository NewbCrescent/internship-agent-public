import { currentCaptchaSession } from "@internship-agent/agent";
import { requestAllowed } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** (Track 113) The CAPTCHA session's view for the tab: phase, message, outcome; never a frame, cookie, or field value. */
export function GET(request: Request): Response {
  if (!requestAllowed(request)) return new Response(null, { status: 403, headers: NO_STORE });
  return Response.json({ session: currentCaptchaSession() }, { headers: NO_STORE });
}
