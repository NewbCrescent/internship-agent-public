import "server-only";

import { captchaRequestAllowed, dashboardAllowedHosts } from "@internship-agent/domain";

/**
 * (Track 113) Whether a request to a CAPTCHA session endpoint comes from the
 * dashboard's own pages: same origin (the request's host, or the proxy's
 * forwarded host), or one of the exact tailnet hosts in
 * INTERNSHIP_AGENT_DASHBOARD_ORIGINS; a cross-site fetch never passes.
 */
export function requestAllowed(request: Request): boolean {
  return captchaRequestAllowed({
    method: request.method,
    origin: request.headers.get("origin"),
    host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    fetchSite: request.headers.get("sec-fetch-site")
  }, dashboardAllowedHosts(process.env));
}
