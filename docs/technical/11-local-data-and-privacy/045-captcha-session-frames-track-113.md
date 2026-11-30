A CAPTCHA session's pictures of the agent's page (Track 113) are kept in the dashboard process's memory only, the latest frame alone, and are never written to disk or to a log.
The candidate's relayed input is never logged.
The session endpoints (`/captchas/session/status`, `/frame`, `/input`) are served by the dashboard, which listens on 127.0.0.1 and reaches the candidate's devices only through Tailscale Serve on the tailnet.
They answer only the dashboard's own origin or an exact host in `INTERNSHIP_AGENT_DASHBOARD_ORIGINS`, refuse cross-site fetches, and accept input and serve pictures only for the active session's id; every answer is marked `no-store`.
The status view carries the phase, messages, the challenge's description, and the outcome; it never carries cookies, passwords, tokens, or field values.
A CAPTCHA token control's value is only tested for presence, never read out, logged, or stored.
The picture shows the agent's page as the candidate would see it in their own browser, including the application's filled fields; it is shown only in the candidate's own tab and is not kept.
