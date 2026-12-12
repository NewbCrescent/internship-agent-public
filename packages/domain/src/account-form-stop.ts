/**
 * (Track 232) The stop an automatic run logs when the application site shows a sign-in or create-account form (a visible
 * password box) before its application form, on a site whose accounts the agent does not handle. The agent creates and
 * signs in to accounts only on Workday and iCIMS sites (with their account settings on), never signs in to the candidate's
 * own accounts, and types nothing into such a form, so only the candidate can clear this stop: it is the candidate's hold,
 * never an automation fault. Seen on Total Quality Logistics' Avature career site (2026-11-26). Pure: no I/O.
 */

const AVATURE_HOST = /(?:^|\.)avature\.net$/;

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The career-site product the page or the posting is on when its host names it ("Avature" for `*.avature.net`), else null. */
export function accountFormSiteName(pageUrl: string, postingUrl?: string | null): string | null {
  return [hostOf(pageUrl), hostOf(postingUrl)].some((host) => host !== null && AVATURE_HOST.test(host)) ? "Avature" : null;
}

/** The stop's text: the host (and product) whose sign-in or account form held the run, and the posting to apply from. */
export function accountFormStopReason(pageUrl: string, postingUrl?: string | null): string {
  const host = hostOf(pageUrl);
  const site = accountFormSiteName(pageUrl, postingUrl);
  const where = host ? ` at ${host}${site ? ` (${site})` : ""}` : "";
  const apply = hostOf(postingUrl) ? `apply from the posting at ${postingUrl} in your own browser` : "apply from the posting in your own browser";
  return `The application site${where} asks you to sign in or create an account first. The agent creates or signs in to accounts only on Workday and iCIMS sites and never signs in to your own accounts, so it typed nothing there; ${apply}.`;
}

/** Track 232's wording and the older one, with or without the pipeline's "needs you" prefix, or as a board label (host printed as <site>). */
const ACCOUNT_FORM_STOP = /^(?:Automatic browser run needs you: )?The application site (?:at \S+ (?:\([A-Za-z][A-Za-z .-]*\) )?)?asks you to sign in or create an account first(?:[.:]|$)/;

/**
 * Whether a logged stop or a board label is this stop: Track 232's wording or the older one ("The application site asks you
 * to sign in or create an account first. Do that in the agent's browser, then start the run yourself."). Pure.
 */
export function isAccountFormStop(text: string | null | undefined): boolean {
  return ACCOUNT_FORM_STOP.test((text ?? "").trim());
}
