import { randomUUID } from "node:crypto";
import { getDatabase, persistNormalizedPosting } from "@internship-agent/db";
import { setFixtureJobStatus } from "../db/job-status-fixture";
import { expect, test } from "@playwright/test";

async function rememberAnswer(
  page: import("@playwright/test").Page,
  question: string,
  answer: string,
  countryCode?: string
) {
  await page.goto("/profile");
  await page.getByLabel("Application question").fill(question);
  if (countryCode) await page.getByLabel(/Country code/).fill(countryCode);
  await page.getByRole("button", { name: "Check memory" }).click();
  await expect(page.getByTestId("needs-input")).toBeVisible();
  await page.getByLabel("Your answer").fill(answer);
  await page.getByRole("button", { name: "Use answer" }).click();
  await expect(page.getByTestId("memory-resolution")).toContainText("user");
}

test("a qualified posting travels from analysis to approval", async ({ page }) => {
  await rememberAnswer(page, "Are you legally authorized to work in the United States?", "yes", "US");
  await rememberAnswer(page, "Do you require sponsorship to work in the United States?", "no", "US");
  await rememberAnswer(page, "What is your available start date?", "2027-06-01");

  await page.goto("/evidence");
  const techClaim = page.locator(".claim-card").filter({ hasText: "declares typescript as a dependency" });
  await techClaim.getByRole("button", { name: "Allow" }).click();
  await expect(techClaim.getByText("ALLOWED", { exact: true })).toBeVisible();

  await page.goto("/jobs");
  const seeded = page.locator(".project-evidence").filter({ hasText: "Northstar Systems" });
  await seeded.locator(".job-card-summary").click();
  await seeded.getByRole("button", { name: /^(Analyze eligibility and fit|Re-analyze)$/ }).click();
  await expect(seeded.getByRole("heading", { name: /Qualified/ })).toBeVisible();

  await seeded.getByRole("button", { name: "Prepare application" }).click();
  await expect(seeded.getByRole("heading", { name: "Verified · ready to apply" })).toBeVisible();

  // Track 112: prepared packages are listed under Applications → Ready to apply; approval stays on the detail page.
  await page.goto("/applications?status=READY_FOR_REVIEW");
  const ready = page.locator(".job-row").filter({ hasText: "Northstar Systems" });
  await expect(ready.getByText("ready to apply")).toBeVisible();
  await ready.getByRole("link", { name: "Open detail" }).click();
  await page.getByRole("button", { name: "Approve package" }).click();
  await expect(page.getByText("Package approved.")).toBeVisible();

  await page.goto("/applications");
  const row = page.locator(".job-row").filter({ hasText: "Northstar Systems" });
  await expect(row.getByText("approved")).toBeVisible();
  await row.getByRole("link", { name: "Open detail" }).click();
  await expect(page.getByRole("heading", { name: "Software Engineering Intern" })).toBeVisible();
  await expect(page.getByText("Timeline").first()).toBeVisible();
  await expect(page.getByText("Stored job description snapshot")).toBeVisible();
  await expect(page.getByText("Source posting")).toBeVisible();
  // Verification reads as a summary; the per-check list stays folded until asked for.
  const checks = page.getByLabel("Verification checks");
  await expect(checks.getByText(/^\d+ checked, all supported/)).toBeVisible();
  await expect(checks).toContainText("resume line");
  const firstCheck = checks.locator(".reason-list li").first();
  await expect(firstCheck).toBeHidden();
  await checks.getByText("Show all checks").click();
  await expect(firstCheck).toBeVisible();

  // Each variant says whether it is the resume this application sends, and prints on request.
  const variant = page.getByTestId("resume-variant").first();
  await expect(variant).toContainText("Will be uploaded as a PDF");
  await variant.locator("summary").click();
  const href = await variant.getByRole("link", { name: "View PDF" }).getAttribute("href");
  const pdf = await page.request.get(href ?? "");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");

  // A resume change marks the prepared package; refreshing rebuilds it and asks for approval again.
  const detailUrl = page.url();
  await page.goto("/resume");
  const project = page.getByRole("region", { name: "Projects" }).getByTestId("resume-entry").first();
  await project.getByRole("button", { name: "Leave off resume" }).click();
  await expect(project.getByText("Library only", { exact: true })).toBeVisible();
  await page.goto(detailUrl);
  await expect(page.getByText("Resume changed since prepared")).toBeVisible();
  await page.getByRole("button", { name: "Refresh with current resume" }).click();
  await expect(page.getByText("Resume changed since prepared")).toHaveCount(0);
  await expect(page.locator(".page-header .status-badge")).toHaveText("ready to apply");
  await page.goto("/resume");
  await page.getByRole("region", { name: "Projects" }).getByTestId("resume-entry").first().getByRole("button", { name: "Put on resume" }).click();
  await page.goto(detailUrl);
  await expect(page.getByText("Resume changed since prepared")).toBeVisible();
  // Refresh all moved to Applications (Track 112).
  await page.goto("/applications");
  await page.getByRole("region", { name: "Resume changes" }).getByRole("button", { name: "Refresh all", exact: true }).click();
  await expect(page.getByText(/^Refreshed 1 application/)).toBeVisible();
  await page.goto(detailUrl);
  await expect(page.getByText("Resume changed since prepared")).toHaveCount(0);
});


test("large lists stay bounded when navigating tabs and pages", async ({ page }) => {
  const database = getDatabase();
  const ids: string[] = [];
  const prefix = `Navigation ${randomUUID().slice(0, 8)}`;
  try {
    for (let index = 0; index < 121; index += 1) {
      const title = `${prefix} Intern ${index}`;
      const { jobId } = persistNormalizedPosting(database, {
        companyName: prefix, title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
        sourceUrl: `https://example.test/navigation/${prefix}/${index}`, externalApplicationUrl: null, companyCareersUrl: null,
        contentHash: title, normalizedText: `${title}\nSynthetic navigation fixture.`, locations: [], compensation: null,
        requirements: [], technologies: [], constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
      });
      ids.push(jobId);
      setFixtureJobStatus(database, jobId, "READY_FOR_REVIEW", "Synthetic navigation fixture.");
    }
    await page.goto("/");
    await expect(page.locator(".job-row")).toHaveCount(20);
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Applications", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Applications", exact: true })).toBeVisible();
    await expect(page.locator(".job-row")).toHaveCount(50);
    await page.goto("/applications?status=READY_FOR_REVIEW");
    const pagination = page.getByRole("navigation", { name: "List pagination" });
    await pagination.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2.*status=READY_FOR_REVIEW/);
    await expect(page.locator(".job-row")).toHaveCount(50);
    await page.goBack();
    await expect(page).toHaveURL(/applications\?status=READY_FOR_REVIEW$/);
    const html = await page.request.get("/applications?status=READY_FOR_REVIEW");
    expect(Buffer.byteLength(await html.text())).toBeLessThan(400_000);
    // Track 112: the Review Queue is gone; old links land on the Answer inbox.
    await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Review Queue" })).toHaveCount(0);
    await page.goto("/review?view=all&page=2");
    await expect(page).toHaveURL(/\/answers$/);
    await expect(page.getByRole("heading", { name: "Answer inbox" })).toBeVisible();
  } finally {
    const remove = database.prepare("DELETE FROM jobs WHERE id = ?");
    for (const id of ids) remove.run(id);
  }
});
