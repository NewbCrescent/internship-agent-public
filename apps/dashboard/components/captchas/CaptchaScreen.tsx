"use client";

import type { CaptchaSessionView } from "@internship-agent/agent";
import { LiveScreen } from "@/components/live/LiveScreen";

/**
 * (Track 113) The live picture of the agent's page while the candidate has
 * the CAPTCHA: the shared live screen (components/live/LiveScreen.tsx, since
 * Track 155) on the CAPTCHA session's endpoints. Keys reach a whole-page
 * check only. Nothing is stored in the browser.
 */
export function CaptchaScreen({ session }: { session: CaptchaSessionView }) {
  return (
    <LiveScreen
      sessionId={session.id}
      live={session.phase === "challenge" || session.phase === "watching"}
      keyboard={session.keyboard}
      framePath="/captchas/session/frame"
      inputPath="/captchas/session/input"
      alt="The agent's browser page with the CAPTCHA"
      hint={session.keyboard ? "Click the picture, then type: keys go to this check only." : null}
      busyText="the agent has the page now"
    />
  );
}
