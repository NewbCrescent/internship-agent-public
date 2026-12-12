// Track 232: a sign-in or create-account form on a site whose accounts the agent does not handle (TQL's Avature career site) is the candidate's account stop, not a manager fault; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "domain-contracts": "Track 232: accountFormStopReason names the host (and Avature for *.avature.net) and the posting to apply from, never the sign-in page's address, and isAccountFormStop reads it and the older wording but not sign-in-choices, iCIMS-wall, Workday- or iCIMS-host, or no-form stops.",
  "pipeline-scoreboard": "Track 232: a job-level stop on a sign-in or create-account form on a site whose accounts the agent does not handle, in the old or the new wording, is needs the candidate and observed as a candidate-owned account stop, while the same form on a Workday host and a plain no-form stop stay manager-owned automation faults (needs a fix).",
  "browser-run-lifecycle": "Track 232: also runs testing-harness/browser-worker/account-form-stop-track232.integration.test.ts: an automatic run on an Avature sign-in form stops with accountFormStopReason, typing and saving nothing, while the same form on a Workday or iCIMS host stops with its own wording, which isAccountFormStop does not read."
};
export const tests = {
  "pipeline-scoreboard": ["testing-harness/agent/account-form-stop-track232.integration.test.ts"],
  "browser-run-lifecycle": ["testing-harness/browser-worker/account-form-stop-track232.integration.test.ts"]
};
