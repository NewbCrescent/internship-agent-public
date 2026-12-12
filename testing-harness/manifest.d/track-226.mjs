// Track 226: saved answers the board listed as not used (Coinbase, Tinder, PatientPoint, Arkansas Blue Cross) register here (sidecar), so no shared description string or test-list line is edited.
export const descriptions = {
  "semantic-question-mapping": "Track 226: a held government-service question about the candidate alone (no relative, spouse, household, employer, open, or negated wording) is AMBIGUOUS with answeredByWording.",
  "memory-resolution": "Track 226: through the stop re-check, the candidate's saved answer to the exact wording of such a held question answers it when it is one offered option (never a clipped label, a spouse wording, or an unoffered answer), and an office-location choice worded \"select the best option below\" and a graduation question naming a degree with a blank field are refreshed as held by rule.",
  "browser-worker-contracts": "Track 226: Workday's \"<file>.pdf: Successfully Uploaded!\" is upload status, never an error, and the planner holds the two Track 226 wordings by rule.",
  "domain-contracts": "Track 226: applicationChoiceFactKey reads \"select the best option below\" after \"work in our office\", and savedFactOptionHold holds a graduation question whose degree field is blank."
};
export const tests = {
  "semantic-question-mapping": ["testing-harness/agent/held-question-corpus-track226.test.ts"],
  "memory-resolution": ["testing-harness/agent/saved-answers-unused-track226.integration.test.ts"],
  "browser-worker-contracts": ["testing-harness/browser-worker/saved-answers-unused-track226.test.ts"]
};
