"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import type { SignInSessionView } from "@internship-agent/agent";
import { closeSignInSessionAction, startSignInSessionAction } from "@/app/sign-ins/actions";
import { LiveScreen } from "@/components/live/LiveScreen";
import { SignInHoldList, type SignInHoldItem } from "@/components/sign-ins/SignInHoldList";
import { SignInSessionStatus } from "@/components/sign-ins/SignInSessionStatus";

/**
 * (Track 155) The Sign-ins tab: the hosts held by a sign-in with a Sign in
 * button each, and the open session's status and live picture. The session's
 * view is polled every second while it is open; the list refreshes once it
 * finishes. Nothing is kept in browser storage.
 */
export function SignInWorkspace({ holds, session: initial, passRunning }: {
  holds: SignInHoldItem[];
  session: SignInSessionView | null;
  passRunning: boolean;
}) {
  const router = useRouter();
  const [session, setSession] = useState<SignInSessionView | null>(initial);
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
      void fetch("/sign-ins/session/status", { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok || stopped) return;
          const body = (await response.json()) as { session: SignInSessionView | null };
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

  const signIn = (host: string) => {
    setMessage(null);
    startTransition(async () => {
      const result = await startSignInSessionAction({ host });
      if (result.status === "started") setSession(result.session);
      else setMessage(result.message);
    });
  };
  const close = () => {
    if (!session) return;
    startTransition(async () => {
      const result = await closeSignInSessionAction({ session: session.id });
      if (result.status === "error") setMessage(result.message);
    });
  };

  return (
    <div className="captcha-workspace">
      {passRunning && !open ? <p className="form-message">A pipeline pass is running now; a sign-in waits for it to finish.</p> : null}
      {message ? <p className="form-message error" role="alert">{message}</p> : null}
      {session ? <SignInSessionStatus session={session} pending={pending} onClose={close} /> : null}
      {session && session.phase === "open" ? (
        <LiveScreen
          sessionId={session.id}
          live
          keyboard
          framePath="/sign-ins/session/frame"
          inputPath="/sign-ins/session/input"
          alt="The agent's browser on the sign-in page"
          hint="Click the picture, then type: your keys go to this page only."
          busyText="the sign-in window is closed"
          textBox
        />
      ) : null}
      <SignInHoldList holds={holds} sessionOpen={open} pending={pending} onSignIn={signIn} />
    </div>
  );
}
