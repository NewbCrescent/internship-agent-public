"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";

import type { AnswerInboxApplication, AnswerInboxGroup, AnswerInboxQuestion, AnswerInboxSubmitResult } from "@internship-agent/agent";
import type { AnswerInboxSort } from "@internship-agent/domain";
import { submitInboxAnswersAction } from "@/app/answers/actions";
import { AnswerInboxSidebar } from "@/components/answers/AnswerInboxSidebar";
import { AnswerInboxTopGroups } from "@/components/answers/AnswerInboxTopGroups";
import { AnswerQuestionField, type TypedAnswer } from "@/components/answers/AnswerQuestionField";
import { AnswerSubmitSummary } from "@/components/answers/AnswerSubmitSummary";

type Typed = { application: AnswerInboxApplication; question: AnswerInboxQuestion; key: string; storage: string; grouped: boolean; entry: TypedAnswer };

/** (Track 218) Where a grouped question's one answer is kept: shared by every attached member of the group. */
const GROUP_PREFIX = "group\u0000";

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
 * (Track 218) Sorted fewest questions left first by default. An identical
 * reusable question on several applications (a group) is typed once, shows on
 * every member, and is sent once, for one member, to be saved for reuse; the
 * saved answer's re-check answers the others where it fits. The client never
 * sends the answer for another application.
 */
export function AnswerInbox({ applications, order, groups, manualOnly }: {
  applications: AnswerInboxApplication[];
  order: Record<AnswerInboxSort, string[]>;
  groups: AnswerInboxGroup[];
  manualOnly: boolean;
}) {
  const [sort, setSort] = useState<AnswerInboxSort>("release");
  const [chosen, setChosen] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, TypedAnswer>>({});
  const [detached, setDetached] = useState<Record<string, true>>({});
  const [result, setResult] = useState<AnswerInboxSubmitResult | null>(null);
  const [pending, startTransition] = useTransition();

  const byId = useMemo(() => new Map(applications.map((application) => [application.runId, application])), [applications]);
  const sorted = order[sort].map((id) => byId.get(id)).filter((application): application is AnswerInboxApplication => Boolean(application));
  const selected = sorted.find((application) => application.runId === chosen) ?? sorted[0] ?? null;

  const groupOf = useMemo(() => {
    const map = new Map<string, AnswerInboxGroup>();
    for (const group of groups) for (const member of group.members) map.set(keyOf(member.runId, member.fieldId), group);
    return map;
  }, [groups]);

  function storageKey(runId: string, fieldId: string): string {
    const key = keyOf(runId, fieldId);
    const group = groupOf.get(key);
    return group && !detached[key] ? `${GROUP_PREFIX}${group.shareKey}` : key;
  }

  const typed: Typed[] = applications.flatMap((application) => application.questions.flatMap((question) => {
    const key = keyOf(application.runId, question.fieldId);
    const storage = storageKey(application.runId, question.fieldId);
    const entry = answers[storage];
    return entry && entry.answer.trim() !== "" ? [{ application, question, key, storage, grouped: storage.startsWith(GROUP_PREFIX), entry }] : [];
  }));
  const typedCounts: Record<string, number> = {};
  for (const item of typed) typedCounts[item.application.runId] = (typedCounts[item.application.runId] ?? 0) + 1;
  const typedApplications = Object.keys(typedCounts).length;

  // (Track 218) A group's answer is sent once, for its first attached member still listed.
  function representative(group: AnswerInboxGroup) {
    return group.members.find((member) => !detached[keyOf(member.runId, member.fieldId)] && byId.has(member.runId)) ?? null;
  }
  const payload: Array<{ runId: string; fieldId: string; answer: string; once: boolean }> = [];
  const sent: Array<{ storage: string; key: string }> = [];
  for (const item of typed) {
    if (item.grouped) {
      const group = groupOf.get(item.key);
      const chosenMember = group ? representative(group) : null;
      if (!chosenMember || chosenMember.runId !== item.application.runId || chosenMember.fieldId !== item.question.fieldId) continue;
      payload.push({ runId: item.application.runId, fieldId: item.question.fieldId, answer: item.entry.answer, once: false });
    } else {
      payload.push({ runId: item.application.runId, fieldId: item.question.fieldId, answer: item.entry.answer, once: onceFor(item.question, item.entry) });
    }
    sent.push({ storage: item.storage, key: item.key });
  }
  const typedGroups = groups
    .filter((group) => (answers[`${GROUP_PREFIX}${group.shareKey}`]?.answer.trim() ?? "") !== "")
    .map((group) => group.shareKey);

  const dirty = typed.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function update(runId: string, fieldId: string, next: TypedAnswer) {
    const key = keyOf(runId, fieldId);
    const group = groupOf.get(key);
    const attached = Boolean(group && !detached[key]);
    if (group && attached && next.once) {
      // (Track 218) "This application only" takes this application out of the group, with its own answer used once.
      setDetached((current) => ({ ...current, [key]: true }));
      setAnswers((current) => ({ ...current, [key]: { answer: next.answer, once: true } }));
    } else if (group && !attached && !next.once) {
      // Unchecking it puts the application back in the group, under the group's answer.
      setDetached((current) => Object.fromEntries(Object.entries(current).filter(([entry]) => entry !== key)));
      setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([entry]) => entry !== key)));
    } else if (group && attached) {
      setAnswers((current) => ({ ...current, [`${GROUP_PREFIX}${group.shareKey}`]: { ...next, once: false } }));
    } else {
      setAnswers((current) => ({ ...current, [key]: next }));
    }
  }

  function submit() {
    if (payload.length === 0) return;
    const answersSent = [...payload];
    const storageSent = [...sent];
    startTransition(async () => {
      const outcome = await submitInboxAnswersAction({ answers: answersSent });
      setResult(outcome);
      if (outcome.status === "done") {
        // Keep only what was not accepted, so it can be corrected and sent again.
        const refused = new Set(outcome.runs.flatMap((run) => run.answers
          .filter((answer) => answer.outcome === "refused")
          .map((answer) => keyOf(run.runId, answer.fieldId))));
        const kept = new Set(storageSent.filter((entry) => refused.has(entry.key)).map((entry) => entry.storage));
        setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => kept.has(key))));
        setDetached((current) => Object.fromEntries(Object.entries(current).filter(([key]) => kept.has(key))));
      }
    });
  }

  return (
    <>
      <AnswerSubmitSummary result={result} />
      {groups.length > 0 ? <AnswerInboxTopGroups groups={groups.slice(0, 10)} typed={typedGroups} onOpen={setChosen} /> : null}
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
              const group = groupOf.get(key);
              const attached = Boolean(group && !detached[key]);
              const entry = answers[storageKey(selected.runId, question.fieldId)];
              const own = group
                ? (selected.questions.length === 1 && selected.browserOnly.length === 0 ? 1 : 0)
                : question.releases;
              const releaseNote = group && attached
                ? `Answering this releases up to ${group.releases} application(s).`
                : `Answering this releases ${own} application(s).`;
              const groupNote = group && attached
                ? `Asked on ${group.applications} applications. Type it once: it is sent once and saved for reuse, and the saved answer then answers the others where it fits (same scope and a matching option).`
                : group
                  ? "Answered for this application only; the other applications keep the shared answer."
                  : null;
              return (
                <AnswerQuestionField
                  key={key}
                  name={`${selected.runId}:${question.fieldId}`}
                  question={question}
                  value={entry ?? { answer: "", once: Boolean(group && detached[key]) }}
                  onChange={(next) => update(selected.runId, question.fieldId, next)}
                  releaseNote={releaseNote}
                  groupNote={groupNote}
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
        <span>{payload.length} answer(s) typed across {typedApplications} application(s)</span>
        <button className="primary-button" type="button" onClick={submit} disabled={pending || manualOnly || payload.length === 0}>
          {pending ? "Submitting…" : "Submit all answers"}
        </button>
      </div>
    </>
  );
}
