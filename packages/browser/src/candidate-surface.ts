import type { CDPSession, Page } from "playwright-core";

import type { CaptchaBox } from "@internship-agent/domain";

import { isChallengeFrameSource } from "./challenge";

/**
 * Track 113: the live page of a candidate-assisted CAPTCHA session, over one
 * Chrome DevTools Protocol session. It streams the page as JPEG frames
 * (Page.startScreencast), relays only the input its caller passes (the
 * candidate's own clicks, scrolls, and keys from the dashboard), and reports
 * where the challenge widgets sit. It never generates input of its own.
 * Frames are handed to the caller and never written anywhere.
 */
export type ScreenFrame = { jpeg: Buffer; width: number; height: number };

export type SurfaceInput =
  | { kind: "mouse"; type: "mousePressed" | "mouseReleased" | "mouseMoved"; x: number; y: number; buttons: number }
  | { kind: "wheel"; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: "key"; type: "rawKeyDown" | "keyDown" | "keyUp"; key: string; code: string; keyCode: number; text?: string }
  | { kind: "text"; text: string };

export type CandidateSurface = {
  startFrames(onFrame: (frame: ScreenFrame) => void): Promise<void>;
  stopFrames(): Promise<void>;
  dispatch(input: SurfaceInput): Promise<void>;
  /** The visible challenge frames' boxes, in main-viewport CSS pixels. */
  challengeRegions(): Promise<CaptchaBox[]>;
  close(): Promise<void>;
};

type ScreencastFrameEvent = { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } };

export async function createCandidateSurface(page: Page): Promise<CandidateSurface> {
  const session: CDPSession = await page.context().newCDPSession(page);
  let listener: ((event: ScreencastFrameEvent) => void) | null = null;

  const stopFrames = async (): Promise<void> => {
    if (!listener) return;
    const current = listener;
    listener = null;
    session.off("Page.screencastFrame", current);
    await session.send("Page.stopScreencast").catch(() => undefined);
  };

  return {
    startFrames: async (onFrame) => {
      await stopFrames();
      const handler = (event: ScreencastFrameEvent): void => {
        void session.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => undefined);
        onFrame({
          jpeg: Buffer.from(event.data, "base64"),
          width: Math.round(event.metadata.deviceWidth),
          height: Math.round(event.metadata.deviceHeight)
        });
      };
      listener = handler;
      session.on("Page.screencastFrame", handler);
      await session.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
    },
    stopFrames,
    dispatch: async (input) => {
      if (input.kind === "mouse") {
        await session.send("Input.dispatchMouseEvent", {
          type: input.type, x: input.x, y: input.y,
          button: input.type === "mouseMoved" ? (input.buttons ? "left" : "none") : "left",
          buttons: input.buttons, clickCount: input.type === "mouseMoved" ? 0 : 1, pointerType: "mouse"
        });
      } else if (input.kind === "wheel") {
        await session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: input.x, y: input.y, deltaX: input.deltaX, deltaY: input.deltaY });
      } else if (input.kind === "key") {
        await session.send("Input.dispatchKeyEvent", {
          type: input.type, key: input.key, code: input.code, windowsVirtualKeyCode: input.keyCode, nativeVirtualKeyCode: input.keyCode,
          ...(input.text ? { text: input.text, unmodifiedText: input.text } : {})
        });
      } else {
        await session.send("Input.insertText", { text: input.text });
      }
    },
    challengeRegions: async () => {
      const boxes: CaptchaBox[] = [];
      const main = page.mainFrame();
      for (const frame of page.frames()) {
        if (frame === main) continue;
        const element = await frame.frameElement().catch(() => null);
        if (!element) continue;
        try {
          const source = (await element.getAttribute("src").catch(() => null)) ?? "";
          if (!isChallengeFrameSource(source) && !isChallengeFrameSource(frame.url())) continue;
          if (!(await element.isVisible().catch(() => false))) continue;
          const box = await element.boundingBox().catch(() => null);
          if (!box || box.width < 20 || box.height < 20) continue;
          boxes.push({ x: box.x, y: box.y, width: box.width, height: box.height });
        } finally {
          await element.dispose().catch(() => undefined);
        }
      }
      return boxes;
    },
    close: async () => {
      await stopFrames();
      await session.detach().catch(() => undefined);
    }
  };
}
