"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { AnswerInboxSubmitResult, MissingInfoRow } from "@internship-agent/agent";
import { submitInboxAnswersAction } from "@/app/answers/actions";
import { onceFor } from "@/components/answers/AnswerInbox";
import { AnswerQuestionField, type TypedAnswer } from "@/components/answers/AnswerQuestionField";
import { AnswerSubmitSummary } from "@/components/answers/AnswerSubmitSummary";

const COMPANY_LIMIT = 5;

/**
 * (Track 161) The ranked missing information. Each row shows how many held questions and applications it would answer,
 * the companies, and example wordings; its answer form is the answer inbox's own question field, saved through the
 * inbox's action (the same saving rules and the same re-check of held applications). Nothing is kept in browser storage.
 */
export function MissingInfoList({ rows, manualOnly }: { rows: MissingInfoRow[]; manualOnly: boolean }) {
  const [answers, setAnswers] = useState<Record<string, TypedAnswer>>({});
  const [result, setResult] = useState<AnswerInboxSubmitResult | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function save(row: MissingInfoRow) {
    const entry = answers[row.id];
    if (!row.answer || !entry || entry.answer.trim() === "") return;
    const { runId, question } = row.answer;
    const payload = [{ runId, fieldId: question.fieldId, answer: entry.answer, once: onceFor(question, entry) }];
    startTransition(async () => {
      const outcome = await submitInboxAnswersAction({ answers: payload });
      setResult(outcome);
      if (outcome.status === "done") {
        // Keep the typed answer only when it was not accepted, so it can be corrected and saved again.
        const refused = outcome.runs.some((run) => run.runId === runId
          && run.answers.some((answer) => answer.fieldId === question.fieldId && answer.outcome === "refused"));
        if (!refused) {
          setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== row.id)));
        }
        router.refresh();
      }
    });
  }

  return (
    <>
      <AnswerSubmitSummary result={result} />
      <ol className="missing-info-list" aria-label="Missing information, ranked">
        {rows.map((row) => {
          const shown = row.companies.slice(0, COMPANY_LIMIT);
          const more = row.companies.length - shown.length;
          const typed = answers[row.id];
          return (
            <li className="missing-info-row" key={row.id} aria-label={row.title}>
              <div className="missing-info-heading">
                <h2>{row.title}</h2>
                <span className="missing-info-counts">
                  Answers {row.questions} held question(s) · fully unblocks {row.fullyUnblocked} application(s) · partly {row.partlyUnblocked}
                </span>
              </div>
              {row.missingItem && row.missingItem !== row.title ? <p className="missing-info-meta">{row.missingItem}</p> : null}
              <p className="missing-info-meta">Companies: {shown.join("; ")}{more > 0 ? `; +${more} more` : ""}</p>
              <ul className="missing-info-examples" aria-label={`Example wordings for ${row.title}`}>
                {row.examples.map((example) => <li key={example}>{example}</li>)}
              </ul>
              {row.answer ? (
                <>
                  <p className="missing-info-note">
                    Answer it for {row.answer.title ? `${row.answer.companyName} — ${row.answer.title}` : row.answer.companyName}; once saved for reuse it answers the same question wherever it fits.
                  </p>
                  <AnswerQuestionField
                    name={`missing:${row.id}`}
                    question={row.answer.question}
                    value={typed ?? { answer: "", once: false }}
                    onChange={(next) => setAnswers((current) => ({ ...current, [row.id]: next }))}
                    sharedTypedOn={null}
                  />
                  {row.answer.question.memory === "once" ? (
                    <p className="missing-info-note">This question is answered for that application only; to add this information to your basis, add it to your Resume or Profile.</p>
                  ) : null}
                </>
              ) : null}
              <div className="missing-info-actions">
                {row.answer ? (
                  <button
                    className="primary-button"
                    type="button"
                    onClick={() => save(row)}
                    disabled={pending || manualOnly || !(typed?.answer.trim())}
                  >
                    {pending ? "Saving…" : "Save answer"}
                  </button>
                ) : null}
                <Link href="/answers">Answer inbox</Link>
                <Link href="/resume">Add to your resume</Link>
                <Link href="/profile">Profile</Link>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
