import { captchaSessionFrame, currentCaptchaSession } from "@internship-agent/agent";
import { requestAllowed } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * (Track 113) The newest picture of the agent's page after `after`, waiting up
 * to 1.5 s: 200 with the JPEG, 204 when none is newer, 404 when the session is
 * not the active one or the agent has the page. Frames are never logged or stored.
 */
export async function GET(request: Request): Promise<Response> {
  if (!requestAllowed(request)) return new Response(null, { status: 403, headers: NO_STORE });
  const query = new URL(request.url).searchParams;
  const session = query.get("session") ?? "";
  const after = query.get("after") ?? "";
  if (!UUID.test(session) || !/^\d{1,12}$/.test(after)) return new Response(null, { status: 400, headers: NO_STORE });
  const view = currentCaptchaSession();
  if (!view || view.id !== session || (view.phase !== "challenge" && view.phase !== "watching")) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
  const frame = await captchaSessionFrame(session, Number(after), 1_500);
  if (!frame) return new Response(null, { status: 204, headers: NO_STORE });
  return new Response(new Uint8Array(frame.jpeg), {
    status: 200,
    headers: { ...NO_STORE, "Content-Type": "image/jpeg", "X-Frame-Seq": String(frame.seq) }
  });
}
