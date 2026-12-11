"use client";

import type { AnswerInboxApplication } from "@internship-agent/agent";
import type { AnswerInboxSort } from "@internship-agent/domain";

const SORTS: Array<{ value: AnswerInboxSort; label: string }> = [
  { value: "release", label: "Fewest left" },
  { value: "recent", label: "Recent" },
  { value: "fit", label: "AI score" }
];

/** (Track 110) The answer inbox's list of held applications; presentation only. */
export function AnswerInboxSidebar({ applications, sort, onSort, selectedId, onSelect, typedCounts }: {
  applications: AnswerInboxApplication[];
  sort: AnswerInboxSort;
  onSort: (sort: AnswerInboxSort) => void;
  selectedId: string | null;
  onSelect: (runId: string) => void;
  typedCounts: Record<string, number>;
}) {
  return (
    <aside className="answer-sidebar panel" aria-label="Applications with questions">
      <div className="answer-sort" role="group" aria-label="Sort applications">
        {SORTS.map((option) => (
          <button key={option.value} type="button" aria-pressed={sort === option.value} onClick={() => onSort(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
      <ul className="answer-app-list">
        {applications.map((application) => {
          const typed = typedCounts[application.runId] ?? 0;
          return (
            <li key={application.runId}>
              <button
                className="answer-app"
                type="button"
                aria-current={application.runId === selectedId ? "true" : undefined}
                onClick={() => onSelect(application.runId)}
              >
                <strong>{application.companyName}</strong>
                {application.title ? <span>{application.title}</span> : null}
                <small>
                  {application.questions.length} question(s) · {application.fitScore === null ? "AI fit unknown" : `AI fit ${application.fitScore}`} · {application.recentLabel}
                </small>
                {typed > 0 ? <span className="answer-typed">{typed} typed</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
