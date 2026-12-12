// Track 234: the AI pause review's note is never mapped, and AI screening consent needs the application or the candidate as its object; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "semantic-question-mapping": "Track 234 (held-question-corpus-track234.test.ts): DeterministicQuestionMapper maps a pause question without the AI pause review's note (withoutPauseReviewNote), so a confidentiality acknowledgment and work-authorization, office, start-date, and on-site questions whose note says \"AI review\" never map to ai_screening_consent or another key only the note suggests, real AI screening and interview-recording consents still map, and planPauseMemory uses the confidentiality answer for this run only.",
  "domain-contracts": "Track 234 (ai-consent-topic-track234.test.ts): aiConsentTopic needs AI screening of the application or the candidate, so an acknowledgment about the job's own AI work (a role, job, or position alone, or what this role involves or requires) is no AI screening consent, the confidentiality acknowledgment is neither AI consent nor signed under the standing settings, and plain AI screening consents still read ai_screening."
};
export const tests = {
  "semantic-question-mapping": ["testing-harness/agent/held-question-corpus-track234.test.ts"]
};
