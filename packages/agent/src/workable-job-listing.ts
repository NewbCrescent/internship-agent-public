import { z } from "zod";
import { identifyPageSource, POSTING_USER_AGENT } from "./posting-page-sources";

/**
 * (Track 230) Workable's public job endpoint (`apply.workable.com/api/v2/accounts/<account>/jobs/<shortcode>`, the one discovery
 * reads a Workable posting from), asked after an automatic run's page at a Workable posting address showed Workable's job board
 * instead of the application (Digital Control, 2026-12-11; the endpoint answered 404 for that job on 2026-12-12). Only the
 * account slug and the shortcode are sent; no candidate data.
 */
export type WorkableJob = { account: string; shortcode: string };
export type WorkableJobListing = WorkableJob & { listed: boolean };
export type WorkableJobListingLookup = (input: { applicationUrl: string }) => Promise<WorkableJobListing | null>;

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;
const MAX_BODY_LENGTH = 5_000_000;
const jobSchema = z.object({ shortcode: z.string() });

/** The account and shortcode of a Workable posting address (`apply.workable.com/<account>/j/<shortcode>[/apply]/`), or null. */
export function workableJobOf(url: string): WorkableJob | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const target = identifyPageSource(parsed);
  return target?.kind === "workable" ? { account: target.account, shortcode: target.shortcode } : null;
}

/**
 * What Workable's job endpoint says about a Workable posting address's job: `listed: false` only when it answers 404, `listed:
 * true` when it answers 200 with the same shortcode. Null for an address that is not a Workable posting (nothing is sent), any
 * other status, a redirect, an over-long or malformed body, another shortcode, or a failed request.
 */
export async function findWorkableJobListing(
  input: { applicationUrl: string },
  fetcher: Fetcher = fetch
): Promise<WorkableJobListing | null> {
  const job = workableJobOf(input.applicationUrl);
  if (!job) return null;
  try {
    const response = await fetcher(`https://apply.workable.com/api/v2/accounts/${encodeURIComponent(job.account)}/jobs/${job.shortcode}`, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": POSTING_USER_AGENT }
    });
    if (response.status === 404) { await response.body?.cancel(); return { ...job, listed: false }; }
    if (response.status !== 200) { await response.body?.cancel(); return null; }
    const text = await response.text();
    if (text.length > MAX_BODY_LENGTH) return null;
    const parsed = jobSchema.safeParse(JSON.parse(text) as unknown);
    if (!parsed.success || parsed.data.shortcode.toUpperCase() !== job.shortcode) return null;
    return { ...job, listed: true };
  } catch {
    return null;
  }
}
