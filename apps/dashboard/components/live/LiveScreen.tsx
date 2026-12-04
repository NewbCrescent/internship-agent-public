"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";

import type { CaptchaInputResult } from "@internship-agent/agent";
import { CAPTCHA_KEYS, type CaptchaInput } from "@internship-agent/domain";

const MOVE_EVERY_MS = 50;
const TEXT_CHUNK = 64;
const TEXT_CHUNKS = 20;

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
 * (Track 113, shared since Track 155) The live picture of the agent's page
 * while the candidate has it: the CAPTCHAs tab's challenge and the Sign-ins
 * tab's sign-in. Frames are fetched one after another from `framePath` and
 * shown from object URLs (the previous one revoked); the candidate's pointer,
 * wheel, and (when `keyboard`) keys are sent to `inputPath` in order. With
 * `textBox`, a password-style box sends pasted text as text input. Nothing is
 * stored in the browser.
 */
export function LiveScreen({ sessionId, live, keyboard, framePath, inputPath, alt, hint, busyText, textBox = false }: {
  sessionId: string;
  live: boolean;
  keyboard: boolean;
  framePath: string;
  inputPath: string;
  alt: string;
  hint: string | null;
  busyText: string;
  textBox?: boolean;
}) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const lastMove = useRef(0);
  const [src, setSrc] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [text, setText] = useState("");

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    let after = 0;
    let current: string | null = null;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const loop = async () => {
      while (!stopped) {
        try {
          const response = await fetch(`${framePath}?session=${encodeURIComponent(sessionId)}&after=${after}`, { cache: "no-store" });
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
  }, [live, sessionId, framePath]);

  const send = useCallback((events: CaptchaInput[]) => {
    chain.current = chain.current.then(async () => {
      try {
        const response = await fetch(inputPath, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId, events })
        });
        if (response.ok) {
          const result = (await response.json()) as CaptchaInputResult;
          setRefusal(result.refused.at(-1)?.reason ?? null);
        } else if (response.status === 409) {
          setRefusal(busyText);
        }
      } catch {
        setRefusal("the input could not be sent");
      }
    });
  }, [sessionId, inputPath, busyText]);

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
    if (!keyboard || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key in CAPTCHA_KEYS) {
      event.preventDefault();
      send([{ type: "key", action, key: event.key }]);
    } else if (action === "down" && event.key.length === 1) {
      event.preventDefault();
      send([{ type: "text", text: event.key }]);
    }
  };

  const onSendText = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!text) return;
    const characters = Array.from(text);
    if (characters.length > TEXT_CHUNK * TEXT_CHUNKS) {
      setRefusal(`the text is longer than ${(TEXT_CHUNK * TEXT_CHUNKS).toLocaleString("en-US")} characters`);
      return;
    }
    const events: CaptchaInput[] = [];
    for (let index = 0; index < characters.length; index += TEXT_CHUNK) {
      events.push({ type: "text", text: characters.slice(index, index + TEXT_CHUNK).join("") });
    }
    setText("");
    send(events);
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
            alt={alt}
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
      {hint ? <p className="captcha-screen-hint">{hint}</p> : null}
      {textBox ? (
        <form className="form-footer" onSubmit={onSendText}>
          <input
            type="password"
            autoComplete="off"
            aria-label="Text to send to the page"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" className="secondary-button">Send to the page</button>
        </form>
      ) : null}
      {refusal ? <p className="captcha-refusal">Not sent: {refusal}.</p> : null}
    </section>
  );
}
