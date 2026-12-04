import { relaySignInInput } from "@internship-agent/agent";
import { captchaInputRequestSchema } from "@internship-agent/domain";
import { requestAllowed } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BYTES = 16 * 1024;

/**
 * (Track 155) Relays the candidate's own clicks, scrolls, keys, and text to
 * the open sign-in session's page. Only the dashboard's origin, only JSON of
 * at most 16 KB, only the open session id; 409 when the session is not open.
 * The input is never logged or stored.
 */
export async function POST(request: Request): Promise<Response> {
  if (!requestAllowed(request)) return new Response(null, { status: 403, headers: NO_STORE });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return new Response(null, { status: 415, headers: NO_STORE });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BYTES) return new Response(null, { status: 413, headers: NO_STORE });
  const body = await request.text();
  if (Buffer.byteLength(body, "utf8") > MAX_BYTES) return new Response(null, { status: 413, headers: NO_STORE });
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400, headers: NO_STORE });
  }
  const parsed = captchaInputRequestSchema.safeParse(raw);
  if (!parsed.success) return new Response(null, { status: 400, headers: NO_STORE });
  const result = await relaySignInInput(parsed.data.session, parsed.data.events);
  if (!result) return new Response(null, { status: 409, headers: NO_STORE });
  return Response.json(result, { headers: NO_STORE });
}
