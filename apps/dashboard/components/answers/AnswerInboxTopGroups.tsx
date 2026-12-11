"use client";

import type { AnswerInboxGroup } from "@internship-agent/agent";

/**
 * (Track 218) The answer inbox's groups that release the most applications:
 * each opens its first application. Presentation only; no answer value is
 * shown.
 */
export function AnswerInboxTopGroups({ groups, typed, onOpen }: {
  groups: AnswerInboxGroup[];
  typed: string[];
  onOpen: (runId: string) => void;
}) {
  return (
    <section className="answer-groups panel" aria-label="Answers that release the most">
      <h2>Answer once, release the most</h2>
      <ol>
        {groups.map((group) => (
          <li key={group.shareKey}>
            <button type="button" onClick={() => onOpen(group.members[0]!.runId)}>
              <strong>{group.label}</strong>
              <small>asked on {group.applications} applications · releases up to {group.releases}</small>
              {typed.includes(group.shareKey) ? <span className="answer-typed">typed</span> : null}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
