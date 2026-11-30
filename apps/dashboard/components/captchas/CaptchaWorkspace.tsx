"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import type { CaptchaHold, CaptchaSessionView } from "@internship-agent/agent";
import { cancelCaptchaSessionAction, startCaptchaSessionAction } from "@/app/captchas/actions";
import { CaptchaHoldList } from "@/components/captchas/CaptchaHoldList";
import { CaptchaScreen } from "@/components/captchas/CaptchaScreen";
import { CaptchaSessionStatus } from "@/components/captchas/CaptchaSessionStatus";

/**
 * (Track 113) The CAPTCHAs tab: the held applications with a Solve button
 * each, and the open session's status and live picture. The session's view is
 * polled every second while it is open; the list refreshes once it finishes.
 * Nothing is kept in browser storage.
 */
export function CaptchaWorkspace({ holds, session: initial, passRunning }: {
  holds: CaptchaHold[];
  session: CaptchaSessionView | null;
  passRunning: boolean;
}) {
  const router = useRouter();
  const [session, setSession] = useState<CaptchaSessionView | null>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const open = session !== null && session.phase !== "finished";
  const sessionId = session?.id ?? null;

  // A refreshed page brings the server's newest view.
  const [shown, setShown] = useState(initial);
  if (initial !== shown) {
    setShown(initial);
    setSession(initial);
  }

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    const timer = setInterval(() => {
      void fetch("/captchas/session/status", { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok || stopped) return;
          const body = (await response.json()) as { session: CaptchaSessionView | null };
          if (!stopped) setSession(body.session);
        })
        .catch(() => undefined);
    }, 1_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [open, sessionId]);

  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) router.refresh();
    wasOpen.current = open;
  }, [open, router]);

  const solve = (jobId: string) => {
    setMessage(null);
    startTransition(async () => {
      const result = await startCaptchaSessionAction({ jobId });
      if (result.status === "started") setSession(result.session);
      else setMessage(result.message);
    });
  };
  const cancel = () => {
    if (!session) return;
    startTransition(async () => {
      const result = await cancelCaptchaSessionAction({ session: session.id });
      if (result.status === "error") setMessage(result.message);
    });
  };

  return (
    <div className="captcha-workspace">
      {passRunning && !open ? <p className="form-message">A pipeline pass is running now; a session waits for it to finish.</p> : null}
      {message ? <p className="form-message error" role="alert">{message}</p> : null}
      {session ? <CaptchaSessionStatus session={session} pending={pending} onCancel={cancel} /> : null}
      {session && (session.phase === "challenge" || session.phase === "watching") ? <CaptchaScreen session={session} /> : null}
      <CaptchaHoldList holds={holds} sessionOpen={open} pending={pending} onSolve={solve} />
    </div>
  );
}
