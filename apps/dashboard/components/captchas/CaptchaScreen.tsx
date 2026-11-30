"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import type { CaptchaInputResult, CaptchaSessionView } from "@internship-agent/agent";
import { CAPTCHA_KEYS, type CaptchaInput } from "@internship-agent/domain";

const MOVE_EVERY_MS = 50;

function fraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The pointer's place on the picture as fractions of its shown size (the picture keeps its aspect ratio, so these are exact). */
function pointIn(image: HTMLImageElement | null, event: { clientX: number; clientY: number }): { x: number; y: number } | null {
  const rect = image?.getBoundingClientRect();
  if (!rect || rect.width === 0 || rect.height === 0) return null;
  return { x: fraction((event.clientX - rect.left) / rect.width), y: fraction((event.clientY - rect.top) / rect.height) };
}

/**
 * (Track 113) The live picture of the agent's page while the candidate has
 * the CAPTCHA. Frames are fetched one after another and shown from object
 * URLs (the previous one revoked); the candidate's pointer, wheel, and (on a
 * whole-page check only) keys are sent to the session in order. Nothing is
 * stored in the browser.
 */
export function CaptchaScreen({ session }: { session: CaptchaSessionView }) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const lastMove = useRef(0);
  const [src, setSrc] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const live = session.phase === "challenge" || session.phase === "watching";
  const sessionId = session.id;

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    let after = 0;
    let current: string | null = null;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const loop = async () => {
      while (!stopped) {
        try {
          const response = await fetch(`/captchas/session/frame?session=${encodeURIComponent(sessionId)}&after=${after}`, { cache: "no-store" });
          if (response.status === 200) {
            const seq = Number(response.headers.get("X-Frame-Seq"));
            const blob = await response.blob();
            if (stopped) break;
            const url = URL.createObjectURL(blob);
            setSrc(url);
            if (current) URL.revokeObjectURL(current);
            current = url;
            if (Number.isFinite(seq)) after = seq;
          } else if (response.status !== 204) {
            await pause(1_000);
          }
        } catch {
          await pause(1_000);
        }
      }
    };
    void loop();
    return () => {
      stopped = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [live, sessionId]);

  const send = useCallback((events: CaptchaInput[]) => {
    chain.current = chain.current.then(async () => {
      try {
        const response = await fetch("/captchas/session/input", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId, events })
        });
        if (response.ok) {
          const result = (await response.json()) as CaptchaInputResult;
          setRefusal(result.refused.at(-1)?.reason ?? null);
        } else if (response.status === 409) {
          setRefusal("the agent has the page now");
        }
      } catch {
        setRefusal("the input could not be sent");
      }
    });
  }, [sessionId]);

  const onPointerDown = (event: PointerEvent<HTMLImageElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointIn(imageRef.current, event);
    if (point) send([{ type: "pointer", action: "down", ...point }]);
  };
  const onPointerUp = (event: PointerEvent<HTMLImageElement>) => {
    if (event.button !== 0) return;
    const point = pointIn(imageRef.current, event);
    if (point) send([{ type: "pointer", action: "up", ...point }]);
  };
  const onPointerMove = (event: PointerEvent<HTMLImageElement>) => {
    const now = Date.now();
    if (now - lastMove.current < MOVE_EVERY_MS) return;
    lastMove.current = now;
    const point = pointIn(imageRef.current, event);
    if (point) send([{ type: "pointer", action: "move", ...point }]);
  };

  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = pointIn(image, event);
      const clamp = (value: number) => Math.min(2_000, Math.max(-2_000, value));
      if (point) send([{ type: "wheel", ...point, deltaX: clamp(event.deltaX), deltaY: clamp(event.deltaY) }]);
    };
    image.addEventListener("wheel", onWheel, { passive: false });
    return () => image.removeEventListener("wheel", onWheel);
  }, [send, src]);

  const onKey = (event: KeyboardEvent<HTMLDivElement>, action: "down" | "up") => {
    if (!session.keyboard || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key in CAPTCHA_KEYS) {
      event.preventDefault();
      send([{ type: "key", action, key: event.key }]);
    } else if (action === "down" && event.key.length === 1) {
      event.preventDefault();
      send([{ type: "text", text: event.key }]);
    }
  };

  return (
    <section className="panel captcha-screen" aria-label="The agent's page">
      <div
        className="captcha-screen-frame"
        tabIndex={0}
        onKeyDown={(event) => onKey(event, "down")}
        onKeyUp={(event) => onKey(event, "up")}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a live object URL, not an optimizable asset
          <img
            ref={imageRef}
            className="captcha-screen-image"
            src={src}
            alt="The agent's browser page with the CAPTCHA"
            draggable={false}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerMove={onPointerMove}
            onContextMenu={(event) => event.preventDefault()}
          />
        ) : (
          <p className="captcha-screen-placeholder">Waiting for the picture of the page…</p>
        )}
      </div>
      {session.keyboard ? <p className="captcha-screen-hint">Click the picture, then type: keys go to this check only.</p> : null}
      {refusal ? <p className="captcha-refusal">Not sent: {refusal}.</p> : null}
    </section>
  );
}
