The served dashboard (`pnpm dashboard:serve`, Track 110) listens on 127.0.0.1 only, so nothing outside the PC reaches it directly.
At the candidate's request (2026-11-30), Tailscale Serve proxies it to the candidate's own tailnet devices, such as the Mac, over HTTPS.
The dashboard has no login of its own, so tailnet membership is its access control; Tailscale Funnel, which would publish it to the internet, is never used.
