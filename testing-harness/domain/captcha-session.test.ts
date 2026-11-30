import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CAPTCHA_HOLD_KINDS,
  CAPTCHA_KEYS,
  captchaInputRequestSchema,
  captchaInputSchema,
  captchaRequestAllowed,
  captchaSessionCancelSchema,
  captchaSessionStartSchema,
  dashboardAllowedHosts,
  pointInCaptchaBoxes,
  scaleCaptchaPoint
} from "@internship-agent/domain";

/**
 * Track 113: the CAPTCHAs tab's input bounds, coordinate scaling, challenge
 * boxes, and the same-origin rule of its session endpoints. Pure.
 */

describe("CAPTCHA hold kinds", () => {
  it("names the five places a CAPTCHA holds an application (Track 114 adds a step before the form)", () => {
    expect(CAPTCHA_HOLD_KINDS).toEqual(["after-submit", "on-form", "page", "step", "account"]);
  });
});

describe("CAPTCHA session input schemas", () => {
  it("accepts the tab's pointer, wheel, key, and text events", () => {
    for (const event of [
      { type: "pointer", action: "down", x: 0, y: 1 },
      { type: "pointer", action: "move", x: 0.5, y: 0.25 },
      { type: "wheel", x: 0.1, y: 0.9, deltaX: -2000, deltaY: 2000 },
      { type: "key", action: "down", key: "Enter" },
      { type: "text", text: "a" }
    ]) {
      expect(captchaInputSchema.safeParse(event).success).toBe(true);
    }
  });

  it.each([
    ["a coordinate above 1", { type: "pointer", action: "down", x: 1.01, y: 0.5 }],
    ["a negative coordinate", { type: "pointer", action: "up", x: -0.1, y: 0.5 }],
    ["a right-button action", { type: "pointer", action: "right", x: 0.5, y: 0.5 }],
    ["a wheel delta beyond 2000", { type: "wheel", x: 0.5, y: 0.5, deltaX: 0, deltaY: 2001 }],
    ["a key not in the table", { type: "key", action: "down", key: "F5" }],
    ["text of 65 characters", { type: "text", text: "x".repeat(65) }],
    ["empty text", { type: "text", text: "" }],
    ["an extra property", { type: "pointer", action: "down", x: 0.5, y: 0.5, button: 2 }],
    ["an unknown type", { type: "script", text: "x" }]
  ])("refuses %s", (_name, event) => {
    expect(captchaInputSchema.safeParse(event).success).toBe(false);
  });

  it("bounds a request to 1..20 events for one session id", () => {
    const event = { type: "pointer", action: "move", x: 0.5, y: 0.5 };
    const session = randomUUID();
    expect(captchaInputRequestSchema.safeParse({ session, events: [event] }).success).toBe(true);
    expect(captchaInputRequestSchema.safeParse({ session, events: Array(20).fill(event) }).success).toBe(true);
    expect(captchaInputRequestSchema.safeParse({ session, events: Array(21).fill(event) }).success).toBe(false);
    expect(captchaInputRequestSchema.safeParse({ session, events: [] }).success).toBe(false);
    expect(captchaInputRequestSchema.safeParse({ session: "not-a-uuid", events: [event] }).success).toBe(false);
    expect(captchaInputRequestSchema.safeParse({ session, events: [event], extra: 1 }).success).toBe(false);
    expect(captchaSessionStartSchema.safeParse({ jobId: randomUUID() }).success).toBe(true);
    expect(captchaSessionStartSchema.safeParse({ jobId: "x" }).success).toBe(false);
    expect(captchaSessionCancelSchema.safeParse({ session, more: true }).success).toBe(false);
  });

  it("keeps exactly the named keys with their protocol codes", () => {
    expect(Object.keys(CAPTCHA_KEYS).sort()).toEqual(
      ["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp", "Backspace", "Delete", "End", "Enter", "Escape", "Home", "Tab"].sort()
    );
    expect(CAPTCHA_KEYS.Enter).toEqual({ code: "Enter", keyCode: 13, text: "\r" });
    expect(CAPTCHA_KEYS.Backspace).toEqual({ code: "Backspace", keyCode: 8 });
    expect(CAPTCHA_KEYS.ArrowDown).toEqual({ code: "ArrowDown", keyCode: 40 });
    expect(CAPTCHA_KEYS.Home?.keyCode).toBe(36);
    expect(CAPTCHA_KEYS.End?.keyCode).toBe(35);
  });
});

describe("scaleCaptchaPoint and pointInCaptchaBoxes", () => {
  it("rounds fractions to page pixels and keeps them inside the frame", () => {
    expect(scaleCaptchaPoint({ x: 0.5, y: 0.5 }, { width: 1280, height: 720 })).toEqual({ x: 640, y: 360 });
    expect(scaleCaptchaPoint({ x: 0.3333, y: 0.6667 }, { width: 100, height: 100 })).toEqual({ x: 33, y: 67 });
    expect(scaleCaptchaPoint({ x: 1, y: 1 }, { width: 1280, height: 720 })).toEqual({ x: 1279, y: 719 });
    expect(scaleCaptchaPoint({ x: 0, y: 0 }, { width: 1280, height: 720 })).toEqual({ x: 0, y: 0 });
  });

  it("widens each box by the margin", () => {
    const boxes = [{ x: 100, y: 100, width: 300, height: 80 }];
    expect(pointInCaptchaBoxes({ x: 250, y: 140 }, boxes)).toBe(true);
    expect(pointInCaptchaBoxes({ x: 92, y: 100 }, boxes)).toBe(true);
    expect(pointInCaptchaBoxes({ x: 91, y: 100 }, boxes)).toBe(false);
    expect(pointInCaptchaBoxes({ x: 408, y: 188 }, boxes)).toBe(true);
    expect(pointInCaptchaBoxes({ x: 409, y: 140 }, boxes)).toBe(false);
    expect(pointInCaptchaBoxes({ x: 91, y: 100 }, boxes, 9)).toBe(true);
    expect(pointInCaptchaBoxes({ x: 250, y: 140 }, [])).toBe(false);
  });
});

describe("the CAPTCHA endpoints' origin rule", () => {
  const request = (overrides: Partial<Parameters<typeof captchaRequestAllowed>[0]> = {}) => ({
    method: "POST", origin: "http://127.0.0.1:3110", host: "127.0.0.1:3110", forwardedHost: null, fetchSite: "same-origin", ...overrides
  });

  it("reads only exact host names from INTERNSHIP_AGENT_DASHBOARD_ORIGINS", () => {
    expect(dashboardAllowedHosts({ INTERNSHIP_AGENT_DASHBOARD_ORIGINS: " Fixture-PC.tailnet-0000.ts.net , *.ts.net, localhost, bad host.example, x.example " }))
      .toEqual(["fixture-pc.tailnet-0000.ts.net", "x.example"]);
    expect(dashboardAllowedHosts({})).toEqual([]);
  });

  it("allows the dashboard's own origin", () => {
    expect(captchaRequestAllowed(request(), [])).toBe(true);
  });

  it("allows the proxy's forwarded host", () => {
    expect(captchaRequestAllowed(request({ origin: "https://dash.example.test", forwardedHost: "dash.example.test, 127.0.0.1" }), [])).toBe(true);
  });

  it("allows an allowed tailnet host behind a 127.0.0.1 Host header", () => {
    const tailnet = "fixture-pc.tailnet-0000.ts.net";
    expect(captchaRequestAllowed(request({ origin: `https://${tailnet}` }), [tailnet])).toBe(true);
    expect(captchaRequestAllowed(request({ origin: `https://${tailnet}` }), [])).toBe(false);
  });

  it("refuses a cross-site fetch even from an allowed origin", () => {
    expect(captchaRequestAllowed(request({ fetchSite: "cross-site" }), [])).toBe(false);
    expect(captchaRequestAllowed(request({ fetchSite: "same-site" }), [])).toBe(false);
  });

  it("allows a GET without Origin but refuses a POST without one", () => {
    expect(captchaRequestAllowed(request({ method: "GET", origin: null, fetchSite: null }), [])).toBe(true);
    expect(captchaRequestAllowed(request({ method: "HEAD", origin: null }), [])).toBe(true);
    expect(captchaRequestAllowed(request({ origin: null }), [])).toBe(false);
  });

  it("refuses a malformed or foreign Origin", () => {
    expect(captchaRequestAllowed(request({ origin: "not a url" }), [])).toBe(false);
    expect(captchaRequestAllowed(request({ origin: "null" }), [])).toBe(false);
    expect(captchaRequestAllowed(request({ origin: "https://elsewhere.example" }), ["fixture-pc.tailnet-0000.ts.net"])).toBe(false);
    expect(captchaRequestAllowed(request({ origin: "ftp://127.0.0.1:3110" }), [])).toBe(false);
  });
});
