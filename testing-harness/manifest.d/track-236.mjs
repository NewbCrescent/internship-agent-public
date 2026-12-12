// Track 236: high-school, secondary-school, and GED graduation or completion dates are never the saved graduation date; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "semantic-question-mapping": "Track 236 (held-question-corpus-track236.test.ts): a high-school, secondary-school, or GED graduation or completion date question (\"Please provide your high school graduation date.\", \"When did you graduate from high school?\", \"Secondary school completion date\", \"GED date\", \"Year of high school graduation\", and the stored pause question with its AI review note) is AMBIGUOUS, never graduation_date, so planPauseMemory uses its answer for this run only and span answering refuses it, while college graduation-date wordings (post-secondary included, Handshake channel scope kept) still map to graduation_date and Track 216's diploma-or-GED questions keep highest_education_completed.",
  "browser-worker-contracts": "Track 236 (high-school-graduation-date-track236.test.ts): the planner never fills a high-school, secondary-school, or GED date question from the college graduation date, whether the field's resolution is a stale graduation_date or held: year questions take the saved high-school end year, date-only and GED questions pause when required."
};
export const tests = {
  "semantic-question-mapping": ["testing-harness/agent/held-question-corpus-track236.test.ts"],
  "browser-worker-contracts": ["testing-harness/browser-worker/high-school-graduation-date-track236.test.ts"]
};
