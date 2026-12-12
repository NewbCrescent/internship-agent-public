import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { getDatabase, listBrowserRuns, persistNormalizedPosting, saveApplicationPackage, saveBrowserRun } from "@internship-agent/db";
import { setFixtureJobStatus } from "../db/job-status-fixture";
import type { PauseRecord, SpanDecision } from "@internship-agent/domain";

/**
 * Track 161: the Missing info tab ranks the information held questions wait on (applications fully unblocked, then
 * questions), never lists a self-identification question, notes the questions span answering has not checked yet, and
 * saves one answer through the answer inbox's action. Fictional postings and held runs in the disposable demo workspace only.
 */

function asked(missingItemKey: string | null, missingItem: string | null): SpanDecision {
  return {
    tier: "B", outcome: "asked", check: "model: new information", verifier: "not_run", citations: [],
    basisVersion: "0123456789abcdef", at: "2026-12-05T00:00:00.000Z", missingItem, missingItemKey
  };
}

function pause(label: string, fieldId: string, overrides: Partial<PauseRecord>): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null, ...overrides
  };
}

function seedHeldApplication(company: string, unique: string, updatedAt: string, pauses: PauseRecord[]): string {
  const database = getDatabase();
  const { jobId } = persistNormalizedPosting(database, {
    companyName: company, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://example.test/jobs/${unique}-${randomUUID().slice(0, 8)}`, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `missing-info-${unique}-${randomUUID().slice(0, 8)}`,
    normalizedText: "Software Intern\nFixture posting for the Missing info tab.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  setFixtureJobStatus(database, jobId, "READY_FOR_REVIEW", "Fixture review state.");
  const packageId = randomUUID();
  saveApplicationPackage(database, { id: packageId, jobId, createdAt: updatedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply/missing-info", status: "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((entry) => ({
      fieldId: entry.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: entry.question, key: null, scope: null, safeguard: false }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: updatedAt, updatedAt
  });
  return jobId;
}

test("the Missing info tab ranks missing information, hides self-identification, and saves one answer (Track 161)", async ({ page }) => {
  const u = randomUUID().slice(0, 8);
  const kitKey = `fixture_kit_${u}`;
  const shiftKey = `fixture_shift_${u}`;
  const kitTitle = `Which fixture kit does the candidate's club use ${u}?`;
  const shiftTitle = `Which fixture shift suits the candidate ${u}?`;
  const kitLabel = `Which fixture kit does your club use ${u}?`;
  const kitLabelTwo = `What fixture kit does the club use ${u}?`;
  const shiftLabel = `Which fixture shift pattern suits you ${u}?`;
  const genderLabel = `Fixture gender ${u}?`;
  const options = ["Alpha kit", "Beta kit"];
  const alpha = `Fixture Missing Alpha ${u}`;
  const beta = `Fixture Missing Beta ${u}`;
  const jobIds = [
    seedHeldApplication(alpha, u, "2026-01-02T10:00:00.000Z", [
      pause(kitLabel, "kit-1", { fieldKind: "radio", options, span: asked(kitKey, kitTitle) }),
      pause(kitLabelTwo, "kit-2", { fieldKind: "radio", options, span: asked(kitKey, kitTitle) })
    ]),
    seedHeldApplication(beta, u, "2026-01-03T10:00:00.000Z", [
      pause(kitLabel, "kit", { fieldKind: "radio", options, span: asked(kitKey, kitTitle) }),
      pause(shiftLabel, "shift", { fieldKind: "text", span: asked(shiftKey, shiftTitle) })
    ]),
    seedHeldApplication(`Fixture Missing Gamma ${u}`, u, "2026-01-04T10:00:00.000Z", [
      pause(genderLabel, "gender", { fieldKind: "radio", sensitive: true, options: ["Woman", "Man", "Decline to answer"] }),
      pause(shiftLabel, "shift", { fieldKind: "text", span: asked(shiftKey, shiftTitle) })
    ]),
    seedHeldApplication(`Fixture Missing Delta ${u}`, u, "2026-01-05T10:00:00.000Z", [
      pause(`Which fixture bench colour do you like ${u}?`, "bench", { fieldKind: "text" })
    ])
  ];
  try {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Missing info" }).click();
    await expect(page.getByRole("heading", { name: "Missing info", level: 1 })).toBeVisible();

    const list = page.getByRole("list", { name: "Missing information, ranked" });
    const kitRow = list.getByRole("listitem", { name: kitTitle, exact: true });
    const shiftRow = list.getByRole("listitem", { name: shiftTitle, exact: true });
    await expect(kitRow).toBeVisible();
    await expect(shiftRow).toBeVisible();
    // Other specs may add rows: only the seeded rows' relative order is checked.
    const order = await list.locator(":scope > li").allInnerTexts();
    expect(order.findIndex((text) => text.includes(kitTitle))).toBeLessThan(order.findIndex((text) => text.includes(shiftTitle)));
    await expect(kitRow).toContainText("Answers 3 held question(s) · fully unblocks 1 application(s) · partly 1");
    await expect(kitRow).toContainText(alpha);
    await expect(kitRow).toContainText(beta);
    await expect(kitRow.getByRole("list", { name: `Example wordings for ${kitTitle}` })).toContainText(kitLabelTwo);
    await expect(shiftRow).toContainText("fully unblocks 0 application(s)");

    await expect(page.getByText(genderLabel)).toHaveCount(0);
    await expect(page.getByText(/Self-identification \(handled locally\)/)).toBeVisible();
    await expect(page.getByText(/\d+ held questions not yet checked by span answering\./)).toBeVisible();

    await kitRow.getByRole("radio", { name: "Beta kit" }).check();
    await kitRow.getByRole("button", { name: "Save answer" }).click();
    const summary = page.getByRole("status", { name: "Submit summary" });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(summary).toContainText(/Saved for reuse|Used for this application only/);
    await expect(summary).not.toContainText("Beta kit");

    const database = getDatabase();
    const kitPauses = jobIds.slice(0, 2).flatMap((jobId) => listBrowserRuns(database, jobId).flatMap((run) => run.pauses))
      .filter((entry) => entry.fieldId.startsWith("kit"));
    expect(kitPauses.some((entry) => entry.status === "answered")).toBe(true);
  } finally {
    const database = getDatabase();
    for (const jobId of jobIds) database.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }
});
