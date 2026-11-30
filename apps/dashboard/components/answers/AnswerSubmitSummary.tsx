import type { AnswerInboxSubmitResult } from "@internship-agent/agent";

/** (Track 110) What one "Submit all answers" did, per application; never shows an answer. */
export function AnswerSubmitSummary({ result }: { result: AnswerInboxSubmitResult | null }) {
  if (!result) return null;
  if (result.status !== "done") return <p className="form-message error" role="status">{result.message}</p>;
  return (
    <section className="answer-summary panel" role="status" aria-label="Submit summary">
      <p>{result.message}</p>
      {result.runs.map((run) => (
        <div key={run.runId}>
          <h3>{run.title ? `${run.companyName} — ${run.title}` : run.companyName}</h3>
          <ul>
            {run.answers.map((answer, index) => (
              <li key={`${answer.fieldId}-${index}`} className={`answer-outcome answer-outcome-${answer.outcome}`}>
                {answer.number !== null ? `Q${answer.number} ` : ""}{answer.label ? `"${answer.label}": ` : ""}{answer.detail}
              </li>
            ))}
          </ul>
          <p>{run.next}</p>
        </div>
      ))}
    </section>
  );
}
