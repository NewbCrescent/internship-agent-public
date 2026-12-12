import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  getDatabase, logApplicationEvent, persistNormalizedPosting, saveApplicationPackage, saveBrowserRun, saveVerificationReport
} from "@internship-agent/db";
import { setFixtureJobStatus } from "../db/job-status-fixture";
import type { PauseRecord } from "@internship-agent/domain";

/**
 * Track 113: the CAPTCHAs tab lists applications held by a CAPTCHA, newest
 * first, with the reason one cannot be solved here, and its session endpoints
 * answer only the dashboard's own origin and the active session. Fictional
 * postings and held runs in the disposable demo workspace only; no session
 * is started (no browser opens for a run). Track 114: an iCIMS account-step
 * CAPTCHA is listed as an account step with the reason it cannot be solved
 * while the server has no iCIMS account setting.
 */

const CHALLENGE_QUESTION = "The application shows an hCaptcha challenge. The agent never solves CAPTCHAs or site checks, so this is the only step left for you: finish this application yourself in your browser.";

function challengePause(): PauseRecord {
  return {
    fieldId: "site-challenge", label: "Visible CAPTCHA challenge", question: CHALLENGE_QUESTION, suggestedKey: null, suggestedScope: null,
    safeguard: true, sensitive: false, upload: false, status: "open", answer: null, draft: null
  };
}

function seedHeldByCaptcha(company: string, unique: string, updatedAt: string, pauses: PauseRecord[]): string {
  const database = getDatabase();
  const { jobId } = persistNormalizedPosting(database, {
    companyName: company, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://example.test/jobs/${unique}-${randomUUID().slice(0, 8)}`, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `captchas-${unique}-${randomUUID().slice(0, 8)}`,
    normalizedText: "Software Intern\nFixture posting for the CAPTCHAs tab.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  setFixtureJobStatus(database, jobId, "APPLYING", "Fixture applying state.");
  const packageId = randomUUID();
  saveApplicationPackage(database, { id: packageId, jobId, createdAt: updatedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://boards.greenhouse.io/fixturecaptcha/jobs/1", status: "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((entry) => ({
      fieldId: entry.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: entry.question, key: null, scope: null, safeguard: entry.safeguard }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: updatedAt, updatedAt
  });
  database.prepare("UPDATE browser_runs SET updated_at = ? WHERE job_id = ?").run(updatedAt, jobId);
  return jobId;
}

const ICIMS_ACCOUNTS_OFF = "iCIMS accounts are off (INTERNSHIP_AGENT_ICIMS_ACCOUNTS), so the agent takes no iCIMS account step; finish it in your own browser.";

/** Track 114: a ready posting whose automatic run waits on iCIMS's account-step CAPTCHA (no run saved). */
function seedIcimsAccountHold(company: string, unique: string): string {
  const database = getDatabase();
  const { jobId } = persistNormalizedPosting(database, {
    companyName: company, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://careers-fixture.icims.com/jobs/9001/job?fixture=${unique}`,
    externalApplicationUrl: `https://careers-fixture.icims.com/jobs/9001/intern/login?fixture=${unique}`, companyCareersUrl: null,
    contentHash: `captchas-icims-${unique}-${randomUUID().slice(0, 8)}`,
    normalizedText: "Software Intern\nFixture posting for the CAPTCHAs tab.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  setFixtureJobStatus(database, jobId, "READY_FOR_REVIEW", "Fixture ready state.");
  const packageId = randomUUID();
  const verifiedAt = new Date().toISOString();
  saveApplicationPackage(database, { id: packageId, jobId, createdAt: verifiedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  saveVerificationReport(database, { packageId, jobId, verifiedAt, checks: [], blocked: false });
  logApplicationEvent(database, {
    jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
    detail: "Automatic browser run waiting: iCIMS careers-fixture.icims.com: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at careers-fixture.icims.com yourself."
  });
  return jobId;
}

test("the CAPTCHAs tab lists held applications and its endpoints answer only the dashboard", async ({ page, baseURL }) => {
  const unique = randomUUID().slice(0, 8);
  const newer = `Fixture Captcha Newer ${unique}`;
  const older = `Fixture Captcha Older ${unique}`;
  const icims = `Fixture Captcha iCIMS ${unique}`;
  const jobIds = [
    seedIcimsAccountHold(icims, unique),
    seedHeldByCaptcha(newer, unique, "2026-11-30T12:00:00.000Z", [challengePause()]),
    seedHeldByCaptcha(older, unique, "2026-11-30T10:00:00.000Z", [
      challengePause(),
      {
        fieldId: "color", label: `Fixture favourite colour ${unique}?`, question: "Fixture favourite colour?", suggestedKey: null, suggestedScope: null,
        safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null
      }
    ])
  ];
  try {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "CAPTCHAs" }).click();
    await expect(page.getByRole("heading", { name: "CAPTCHAs", level: 1 })).toBeVisible();

    const list = page.getByRole("list", { name: "Applications held by a CAPTCHA" });
    const rows = list.locator(".captcha-hold");
    const newerRow = rows.filter({ hasText: newer });
    const olderRow = rows.filter({ hasText: older });
    await expect(newerRow).toHaveCount(1);
    await expect(olderRow).toHaveCount(1);
    await expect(newerRow).toContainText("Software Intern");
    await expect(newerRow).toContainText("On the form");
    await expect(newerRow).toContainText("an hCaptcha challenge");
    await expect(newerRow).toContainText("boards.greenhouse.io");
    // Newest first (other specs may list more).
    const order = await rows.allInnerTexts();
    expect(order.findIndex((text) => text.includes(newer))).toBeLessThan(order.findIndex((text) => text.includes(older)));
    await expect(olderRow.getByRole("button", { name: `Solve the CAPTCHA for ${older} — Software Intern` })).toBeDisabled();
    await expect(olderRow).toContainText("It also waits for your answers to 1 question(s); answer them in the Answer inbox first.");
    // Track 114: the iCIMS account step, listed with why it cannot be solved here (the test server has no iCIMS account setting).
    const icimsRow = rows.filter({ hasText: icims });
    await expect(icimsRow).toHaveCount(1);
    await expect(icimsRow).toContainText("Account step");
    await expect(icimsRow).toContainText("iCIMS's CAPTCHA on its account step");
    await expect(icimsRow).toContainText("careers-fixture.icims.com");
    await expect(icimsRow.getByRole("button", { name: `Solve the CAPTCHA for ${icims} — Software Intern` })).toBeDisabled();
    await expect(icimsRow).toContainText(ICIMS_ACCOUNTS_OFF);

    const status = await page.request.get("/captchas/session/status");
    expect(status.status()).toBe(200);
    expect(status.headers()["cache-control"]).toContain("no-store");
    expect(await status.json()).toEqual({ session: null });
    expect((await page.request.get(`/captchas/session/frame?session=${randomUUID()}&after=0`)).status()).toBe(404);
    expect((await page.request.get("/captchas/session/frame?session=not-a-session&after=0")).status()).toBe(400);
    const input = { session: randomUUID(), events: [{ type: "pointer", action: "down", x: 0.5, y: 0.5 }] };
    expect((await page.request.post("/captchas/session/input", { data: input, headers: { origin: "https://elsewhere.example" } })).status()).toBe(403);
    const origin = new URL(baseURL ?? page.url()).origin;
    expect((await page.request.post("/captchas/session/input", { data: input, headers: { origin } })).status()).toBe(409);
    expect((await page.request.post("/captchas/session/input", { data: { ...input, events: [] }, headers: { origin } })).status()).toBe(400);
  } finally {
    const database = getDatabase();
    for (const jobId of jobIds) database.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }
});
