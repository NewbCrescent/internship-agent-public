"use client";

import type { ReactNode } from "react";

import type { AnswerInboxQuestion } from "@internship-agent/agent";

/** `choices` (Track 111): the options checked on a check-all-that-apply question; `answer` holds them joined by "; ". */
export type TypedAnswer = { answer: string; once: boolean; choices?: string[] };

/** Radio buttons up to this many options; a drop-down beyond it. */
const RADIO_LIMIT = 6;

function capitalised(text: string): string {
  return text ? `${text.charAt(0).toLocaleUpperCase("en-US")}${text.slice(1)}` : text;
}

/**
 * (Track 110) One open question in the answer inbox; presentation and input only.
 * (Track 218) `releaseNote` says how many applications answering it releases;
 * `groupNote` replaces the "also asked on" line when given (null shows neither).
 */
export function AnswerQuestionField({ name, question, value, onChange, releaseNote, groupNote }: {
  name: string;
  question: AnswerInboxQuestion;
  value: TypedAnswer;
  onChange: (next: TypedAnswer) => void;
  releaseNote?: string | null;
  groupNote?: string | null;
}) {
  const setAnswer = (answer: string) => onChange({ ...value, answer });
  const { label } = question;

  let input: ReactNode;
  if (question.input === "choices") {
    // (Track 111) Several options; an exclusive option ("None of the Above") clears the others, and any other option clears it.
    const chosen = new Set(value.choices ?? []);
    const exclusive = new Set(question.exclusive);
    const toggle = (option: string, checked: boolean) => {
      const next = new Set(chosen);
      if (!checked) next.delete(option);
      else if (exclusive.has(option)) {
        next.clear();
        next.add(option);
      } else {
        for (const other of exclusive) next.delete(other);
        next.add(option);
      }
      const ordered = question.options.filter((entry) => next.has(entry));
      // The same separator as the domain's MULTI_SELECT_JOIN ("; ").
      onChange({ ...value, choices: ordered, answer: ordered.join("; ") });
    };
    input = (
      <>
        <p className="answer-memory">
          Check every option that applies.
          {question.exclusive.length ? ` ${question.exclusive.map((option) => `“${option}”`).join(" or ")} clears the others.` : ""}
        </p>
        <div className="answer-options" role="group" aria-label={label}>
          {question.options.map((option) => (
            <label key={option}>
              <input type="checkbox" name={name} value={option} checked={chosen.has(option)} onChange={(event) => toggle(option, event.target.checked)} /> {option}
            </label>
          ))}
        </div>
      </>
    );
  } else if (question.input === "choice" && question.options.length <= RADIO_LIMIT) {
    input = (
      <div className="answer-options" role="radiogroup" aria-label={label}>
        {question.options.map((option) => (
          <label key={option}>
            <input type="radio" name={name} value={option} checked={value.answer === option} onChange={() => setAnswer(option)} /> {option}
          </label>
        ))}
      </div>
    );
  } else if (question.input === "choice") {
    input = (
      <select aria-label={label} value={value.answer} onChange={(event) => setAnswer(event.target.value)}>
        <option value="">Choose…</option>
        {question.options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    );
  } else if (question.input === "yesno") {
    input = (
      <div className="answer-options" role="radiogroup" aria-label={label}>
        {["Yes", "No"].map((option) => (
          <label key={option}>
            <input type="radio" name={name} value={option} checked={value.answer === option} onChange={() => setAnswer(option)} /> {option}
          </label>
        ))}
      </div>
    );
  } else if (question.input === "confirm") {
    input = (
      <label>
        <input type="checkbox" checked={value.answer === "yes"} onChange={(event) => setAnswer(event.target.checked ? "yes" : "")} /> Keep the attached resume
      </label>
    );
  } else if (question.input === "textarea") {
    input = <textarea aria-label={label} rows={5} value={value.answer} onChange={(event) => setAnswer(event.target.value)} />;
  } else {
    input = <input type="text" aria-label={label} value={value.answer} onChange={(event) => setAnswer(event.target.value)} />;
  }

  return (
    <fieldset className="answer-question">
      <legend>Q{question.number}. {label}</legend>
      {question.fullQuestion ? (
        <details className="answer-full-question">
          <summary>Full question</summary>
          <p>{question.fullQuestion}</p>
        </details>
      ) : null}
      <p className="answer-held">Why it is held: {question.heldBecause}</p>
      <p className="answer-memory">{capitalised(question.hint)}</p>
      {typeof releaseNote === "string" ? <p className="answer-release">{releaseNote}</p> : null}
      {input}
      {question.memory === "fact" || question.memory === "question" ? (
        <label>
          <input type="checkbox" checked={value.once} onChange={(event) => onChange({ ...value, once: event.target.checked })} /> Use for this application only (do not save it)
        </label>
      ) : null}
      {question.suggestion ? (
        <>
          <blockquote className="draft-text">
            <strong>AI suggestion (sent only if you use it)</strong>
            {"\n"}
            {question.suggestion}
          </blockquote>
          <button type="button" onClick={() => setAnswer(question.suggestion ?? "")}>Use this suggestion</button>
        </>
      ) : null}
      {groupNote === undefined && question.sharedWith > 0 ? (
        <p className="answer-shared">
          Also asked on {question.sharedWith} other application(s). Once saved, your answer is reused there where it fits (same scope and a matching option); answer it once.
        </p>
      ) : null}
      {typeof groupNote === "string" ? <p className="answer-shared">{groupNote}</p> : null}
      {question.sensitive ? <p className="answer-sensitive">Answered for this application only; never saved or reused.</p> : null}
    </fieldset>
  );
}
