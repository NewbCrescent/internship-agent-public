"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";

import type { AnswerInboxApplication, AnswerInboxQuestion, AnswerInboxSubmitResult } from "@internship-agent/agent";
import type { AnswerInboxSort } from "@internship-agent/domain";
import { submitInboxAnswersAction } from "@/app/answers/actions";
import { AnswerInboxSidebar } from "@/components/answers/AnswerInboxSidebar";
import { AnswerQuestionField, type TypedAnswer } from "@/components/answers/AnswerQuestionField";
import { AnswerSubmitSummary } from "@/components/answers/AnswerSubmitSummary";

type Typed = { application: AnswerInboxApplication; question: AnswerInboxQuestion; key: string; entry: TypedAnswer };

function keyOf(runId: string, fieldId: string): string {
  return `${runId}\u0000${fieldId}`;
}

/** What is sent for a typed answer: used-once questions (and every sensitive one) never ask to be saved. */
export function onceFor(question: AnswerInboxQuestion, entry: TypedAnswer): boolean {
  if (question.memory === "once") return true;
  if (question.memory === "confirm") return false;
  return entry.once;
}

/**
 * (Track 110) The answer inbox: a sidebar of held applications (sorted by
 * recent or AI score) and the selected application's open questions. Typed
 * answers stay in this page's state while switching applications, and one
 * button submits them all. Nothing is kept in browser storage.
 */
export function AnswerInbox({ applications, order, manualOnly }: {
  applications: AnswerInboxApplication[];
  order: Record<AnswerInboxSort, string[]>;
  manualOnly: boolean;
}) {
  const [sort, setSort] = useState<AnswerInboxSort>("recent");
  const [chosen, setChosen] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, TypedAnswer>>({});
  const [result, setResult] = useState<AnswerInboxSubmitResult | null>(null);
  const [pending, startTransition] = useTransition();

  const byId = useMemo(() => new Map(applications.map((application) => [application.runId, application])), [applications]);
  const sorted = order[sort].map((id) => byId.get(id)).filter((application): application is AnswerInboxApplication => Boolean(application));
  const selected = sorted.find((application) => application.runId === chosen) ?? sorted[0] ?? null;

  const typed: Typed[] = applications.flatMap((application) => application.questions.flatMap((question) => {
    const key = keyOf(application.runId, question.fieldId);
    const entry = answers[key];
    return entry && entry.answer.trim() !== "" ? [{ application, question, key, entry }] : [];
  }));
  const typedCounts: Record<string, number> = {};
  for (const item of typed) typedCounts[item.application.runId] = (typedCounts[item.application.runId] ?? 0) + 1;
  const typedApplications = Object.keys(typedCounts).length;

  // A reusable question typed on one application: the same question elsewhere can be left empty.
  const typedShared = new Map<string, { runId: string; companyName: string }>();
  for (const item of typed) {
    if (item.question.shareKey && !onceFor(item.question, item.entry) && !typedShared.has(item.question.shareKey)) {
      typedShared.set(item.question.shareKey, { runId: item.application.runId, companyName: item.application.companyName });
    }
  }

  const dirty = typed.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function update(runId: string, fieldId: string, next: TypedAnswer) {
    setAnswers((current) => ({ ...current, [keyOf(runId, fieldId)]: next }));
  }

  function submit() {
    const payload = typed.map(({ application, question, entry }) => ({
      runId: application.runId,
      fieldId: question.fieldId,
      answer: entry.answer,
      once: onceFor(question, entry)
    }));
    if (payload.length === 0) return;
    startTransition(async () => {
      const outcome = await submitInboxAnswersAction({ answers: payload });
      setResult(outcome);
      if (outcome.status === "done") {
        // Keep only what was not accepted, so it can be corrected and sent again.
        const refused = new Set(outcome.runs.flatMap((run) => run.answers
          .filter((answer) => answer.outcome === "refused")
          .map((answer) => keyOf(run.runId, answer.fieldId))));
        setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => refused.has(key))));
      }
    });
  }

  return (
    <>
      <AnswerSubmitSummary result={result} />
      <div className="answer-layout">
        <AnswerInboxSidebar
          applications={sorted}
          sort={sort}
          onSort={setSort}
          selectedId={selected?.runId ?? null}
          onSelect={setChosen}
          typedCounts={typedCounts}
        />
        {selected ? (
          <section className="answer-main panel" aria-label={`Questions for ${selected.companyName} — ${selected.title}`}>
            <header className="answer-main-header">
              <h2>{selected.title ? `${selected.companyName} — ${selected.title}` : selected.companyName}</h2>
              <small>
                {selected.atsKind} · run {selected.runRef} · updated {selected.recentLabel} · AI fit {selected.fitScore ?? "unknown"}
              </small>
              <Link href={`/applications/${selected.jobId}`}>Open application page</Link>
            </header>
            {selected.questions.map((question) => {
              const key = keyOf(selected.runId, question.fieldId);
              const entry = answers[key];
              const shared = question.shareKey ? typedShared.get(question.shareKey) : undefined;
              const sharedTypedOn = shared && shared.runId !== selected.runId && !(entry && entry.answer.trim() !== "") ? shared.companyName : null;
              return (
                <AnswerQuestionField
                  key={key}
                  name={`${selected.runId}:${question.fieldId}`}
                  question={question}
                  value={entry ?? { answer: "", once: false }}
                  onChange={(next) => update(selected.runId, question.fieldId, next)}
                  sharedTypedOn={sharedTypedOn}
                />
              );
            })}
            {selected.browserOnly.length > 0 ? (
              <div>
                <h3>Needs the browser</h3>
                <ul className="answer-browser-list">
                  {selected.browserOnly.map((item) => (
                    <li key={item.number}>Q{item.number} {item.label} — {item.hint}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
      <div className="answer-footer">
        <span>{typed.length} answer(s) typed across {typedApplications} application(s)</span>
        <button className="primary-button" type="button" onClick={submit} disabled={pending || manualOnly || typed.length === 0}>
          {pending ? "Submitting…" : "Submit all answers"}
        </button>
      </div>
    </>
  );
}
