import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { getDatabase, listBrowserRuns, persistNormalizedPosting, saveApplicationPackage, saveBrowserRun } from "@internship-agent/db";
import { setFixtureJobStatus } from "../db/job-status-fixture";
import type { PauseRecord } from "@internship-agent/domain";

/**
 * Track 110: the answer inbox lists held applications in the sidebar, keeps
 * typed answers while switching between them, and submits them all at once.
 * Fictional postings and held runs in the disposable demo workspace only.
 * Track 218: the Fewest left order is the default, and an identical question on
 * several applications is typed once and released together.
 */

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
    contentHash: `answer-inbox-${unique}-${randomUUID().slice(0, 8)}`,
    normalizedText: "Software Intern\nFixture posting for the answer inbox.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  setFixtureJobStatus(database, jobId, "READY_FOR_REVIEW", "Fixture review state.");
  const packageId = randomUUID();
  saveApplicationPackage(database, { id: packageId, jobId, createdAt: updatedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply/answer-inbox", status: "paused-needs-input", packageId,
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

test("the answer inbox keeps answers across applications and submits them all at once", async ({ page }) => {
  const unique = randomUUID().slice(0, 8);
  const alpha = `Fixture Inbox Alpha ${unique}`;
  const beta = `Fixture Inbox Beta ${unique}`;
  const editorLabel = `Fixture favourite editor ${unique}?`;
  const shiftLabel = `Fixture preferred shift ${unique}?`;
  const storyLabel = `Fixture project story ${unique}`;
  const jobIds = [
    seedHeldApplication(alpha, unique, "2026-01-02T10:00:00.000Z", [
      pause(editorLabel, "editor", { fieldKind: "text" }),
      pause(shiftLabel, "shift", { fieldKind: "radio", options: ["Morning", "Evening"] })
    ]),
    seedHeldApplication(beta, unique, new Date().toISOString(), [
      pause(storyLabel, "story", { fieldKind: "textarea" })
    ])
  ];
  try {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Answer inbox" }).click();
    await expect(page.getByRole("heading", { name: "Answer inbox", level: 1 })).toBeVisible();

    const sidebar = page.getByRole("complementary", { name: "Applications with questions" });
    const entries = sidebar.locator(".answer-app");
    await expect(entries.filter({ hasText: alpha })).toHaveCount(1);
    await expect(entries.filter({ hasText: beta })).toHaveCount(1);
    // (Track 218) Fewest left is the default order; switch to Recent for the recent-order check.
    await expect(sidebar.getByRole("button", { name: "Fewest left", exact: true })).toHaveAttribute("aria-pressed", "true");
    const recent = sidebar.getByRole("button", { name: "Recent", exact: true });
    await recent.click();
    await expect(recent).toHaveAttribute("aria-pressed", "true");
    // Recent first: the newer application comes before the older one (other specs may list more).
    const recentOrder = await entries.allInnerTexts();
    expect(recentOrder.findIndex((text) => text.includes(beta))).toBeLessThan(recentOrder.findIndex((text) => text.includes(alpha)));

    const aiScore = sidebar.getByRole("button", { name: "AI score", exact: true });
    await aiScore.click();
    await expect(aiScore).toHaveAttribute("aria-pressed", "true");
    await expect(sidebar.getByRole("button", { name: "Recent", exact: true })).toHaveAttribute("aria-pressed", "false");

    await entries.filter({ hasText: alpha }).click();
    const alphaMain = page.getByRole("region", { name: `Questions for ${alpha} — Software Intern` });
    await alphaMain.getByRole("textbox", { name: editorLabel }).fill(`QuokkaEdit ${unique}`);
    await expect(entries.filter({ hasText: alpha })).toContainText("1 typed");

    await entries.filter({ hasText: beta }).click();
    const betaMain = page.getByRole("region", { name: `Questions for ${beta} — Software Intern` });
    await betaMain.getByRole("textbox", { name: storyLabel }).fill(`I built the ZebraLantern tracker ${unique}.`);

    await entries.filter({ hasText: alpha }).click();
    await expect(alphaMain.getByRole("textbox", { name: editorLabel })).toHaveValue(`QuokkaEdit ${unique}`);
    await expect(page.getByText("2 answer(s) typed across 2 application(s)")).toBeVisible();

    await page.getByRole("button", { name: "Submit all answers" }).click();
    const summary = page.getByRole("status", { name: "Submit summary" });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(summary).toContainText(alpha);
    await expect(summary).toContainText(beta);
    await expect(summary).toContainText(/Saved for reuse|Used for this application only/);
    await expect(summary).not.toContainText("QuokkaEdit");
    await expect(summary).not.toContainText("ZebraLantern");

    // The refreshed sidebar: the fully answered application is gone, the other keeps its unanswered radio question.
    await expect(entries.filter({ hasText: beta })).toHaveCount(0);
    await expect(entries.filter({ hasText: alpha })).toContainText("1 question");
    await expect(page.getByText("0 answer(s) typed across 0 application(s)")).toBeVisible();
  } finally {
    const database = getDatabase();
    for (const jobId of jobIds) database.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }
});

test("an identical question on several applications is typed once and released together (Track 218)", async ({ page }) => {
  const unique = randomUUID().slice(0, 8);
  const first = `Fixture Group Alpha ${unique}`;
  const second = `Fixture Group Beta ${unique}`;
  const third = `Fixture Group Gamma ${unique}`;
  const shiftLabel = `Fixture preferred shift ${unique}?`;
  const shift = () => pause(shiftLabel, "shift", { fieldKind: "radio", options: ["Morning", "Evening"] });
  const jobIds = [
    seedHeldApplication(first, unique, "2026-01-02T10:00:00.000Z", [shift()]),
    seedHeldApplication(second, unique, "2026-01-03T10:00:00.000Z", [shift()]),
    seedHeldApplication(third, unique, new Date().toISOString(), [
      shift(),
      // Left unanswered, so this application stays listed after the submit.
      pause(`Fixture favourite colour ${unique}?`, "colour", { fieldKind: "text" })
    ])
  ];
  try {
    await page.goto("/answers");
    await expect(page.getByRole("heading", { name: "Answer inbox", level: 1 })).toBeVisible();
    const sidebar = page.getByRole("complementary", { name: "Applications with questions" });
    const entries = sidebar.locator(".answer-app");
    await expect(sidebar.getByRole("button", { name: "Fewest left", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(entries.filter({ hasText: third })).toHaveCount(1);
    const order = await entries.allInnerTexts();
    const at = (company: string) => order.findIndex((text) => text.includes(company));
    expect(at(first)).toBeLessThan(at(third));
    expect(at(second)).toBeLessThan(at(third));

    await entries.filter({ hasText: first }).click();
    const firstMain = page.getByRole("region", { name: `Questions for ${first} — Software Intern` });
    await expect(firstMain.getByText("Answering this releases up to 2 application(s).")).toBeVisible();
    await expect(firstMain.getByText(/Asked on 3 applications/)).toBeVisible();
    await firstMain.getByRole("radiogroup", { name: shiftLabel }).getByRole("radio", { name: "Morning", exact: true }).check();
    for (const company of [first, second, third]) await expect(entries.filter({ hasText: company })).toContainText("1 typed");
    await expect(page.getByText("1 answer(s) typed across 3 application(s)")).toBeVisible();

    await entries.filter({ hasText: second }).click();
    const secondMain = page.getByRole("region", { name: `Questions for ${second} — Software Intern` });
    await expect(secondMain.getByRole("radiogroup", { name: shiftLabel }).getByRole("radio", { name: "Morning", exact: true })).toBeChecked();

    const groups = page.getByRole("region", { name: "Answers that release the most" });
    const groupItem = groups.getByRole("listitem").filter({ hasText: shiftLabel });
    await expect(groupItem).toContainText("releases up to 2");

    await page.getByRole("button", { name: "Submit all answers" }).click();
    const summary = page.getByRole("status", { name: "Submit summary" });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(summary).toContainText("Saved for reuse");
    await expect(summary).toContainText("Your saved answers also answered");

    await expect(entries.filter({ hasText: first })).toHaveCount(0);
    await expect(entries.filter({ hasText: second })).toHaveCount(0);
    await expect(entries.filter({ hasText: third })).toContainText("1 question");
    const database = getDatabase();
    for (const jobId of jobIds) {
      const stored = listBrowserRuns(database, jobId)[0];
      expect(stored?.pauses.find((entry) => entry.fieldId === "shift")).toMatchObject({ status: "answered", answer: "Morning" });
    }
  } finally {
    const database = getDatabase();
    for (const jobId of jobIds) database.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }
});

test("a check-all-that-apply question shows checkboxes, None clears the others, and the set is submitted (Track 111)", async ({ page }) => {
  const unique = randomUUID().slice(0, 8);
  const company = `Fixture Inbox Gamma ${unique}`;
  const label = `Which fixture tools have you used ${unique}?`;
  const jobId = seedHeldApplication(company, unique, new Date().toISOString(), [
    pause(label, "ia-control-2", { fieldKind: "checkbox", multiple: true, options: ["Fixture Alpha", "Fixture Beta", "Fixture Gamma", "None of the Above"] }),
    // Left unanswered, so the application stays listed and the submit summary is shown.
    pause(`Fixture favourite colour ${unique}?`, "colour", { fieldKind: "text" })
  ]);
  try {
    await page.goto("/answers");
    await expect(page.getByRole("heading", { name: "Answer inbox", level: 1 })).toBeVisible();
    const sidebar = page.getByRole("complementary", { name: "Applications with questions" });
    await sidebar.locator(".answer-app").filter({ hasText: company }).click();
    const main = page.getByRole("region", { name: `Questions for ${company} — Software Intern` });
    const group = main.getByRole("group", { name: label, exact: true });
    await expect(group.getByRole("checkbox")).toHaveCount(4);
    await expect(main.getByText("Check every option that applies. “None of the Above” clears the others.")).toBeVisible();
    const box = (name: string) => group.getByRole("checkbox", { name, exact: true });

    await box("Fixture Alpha").check();
    await box("Fixture Gamma").check();
    await expect(box("Fixture Alpha")).toBeChecked();
    await expect(box("Fixture Gamma")).toBeChecked();
    await box("None of the Above").check();
    await expect(box("None of the Above")).toBeChecked();
    await expect(box("Fixture Alpha")).not.toBeChecked();
    await expect(box("Fixture Gamma")).not.toBeChecked();
    await box("Fixture Beta").check();
    await expect(box("None of the Above")).not.toBeChecked();
    await expect(box("Fixture Beta")).toBeChecked();
    await box("Fixture Beta").uncheck();
    await box("Fixture Gamma").check();
    await box("Fixture Alpha").check();

    await page.getByRole("button", { name: "Submit all answers" }).click();
    const summary = page.getByRole("status", { name: "Submit summary" });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(summary).toContainText(company);
    await expect(summary).not.toContainText("Fixture Alpha; Fixture Gamma");
    const stored = listBrowserRuns(getDatabase(), jobId)[0];
    expect(stored?.pauses[0]).toMatchObject({ status: "answered", answer: "Fixture Alpha; Fixture Gamma" });
  } finally {
    getDatabase().prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }
});
