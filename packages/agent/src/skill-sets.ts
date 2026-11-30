import type { DatabaseSync } from "node:sqlite";

import { getCurrentFact, saveCandidateFact } from "@internship-agent/db";
import { formatMultiSelectAnswer, mergeSkillSet, normalizeAnswerText, splitMultiSelectAnswer, type SkillSetKey } from "@internship-agent/domain";

/**
 * (Track 111) The candidate's saved skill sets (programming languages, ML
 * frameworks): read for check-all-that-apply questions and grown only from the
 * candidate's own answers to them. Never written from the resume, a model, or
 * an inference.
 */

const GLOBAL = { kind: "global" } as const;

function savedItems(database: DatabaseSync, candidateId: string, key: SkillSetKey): string[] | null {
  const fact = getCurrentFact(database, candidateId, key, GLOBAL);
  return fact && typeof fact.value === "string" ? splitMultiSelectAnswer(fact.value) : null;
}

/** The union of the saved sets for `keys` (in order), with the first key that has a saved fact; null when none is saved. */
export function savedSkillSet(
  database: DatabaseSync,
  candidateId: string,
  keys: readonly SkillSetKey[]
): { key: SkillSetKey; items: string[] } | null {
  let first: SkillSetKey | null = null;
  let items: string[] = [];
  for (const key of keys) {
    const saved = savedItems(database, candidateId, key);
    if (saved === null) continue;
    first ??= key;
    items = mergeSkillSet(items, saved);
  }
  return first === null ? null : { key: first, items };
}

/**
 * Adds the options the candidate chose to the saved set for `key` (never
 * removes an item; exclusive "None" and "Other…" options are never added).
 * "saved" when the fact was written, "unchanged" when the set already held
 * them, null when nothing remains to save (a "None"-only answer).
 */
export function saveSkillSetAnswer(
  database: DatabaseSync,
  candidateId: string,
  key: SkillSetKey,
  chosen: string[],
  question: string
): "saved" | "unchanged" | null {
  const current = savedItems(database, candidateId, key) ?? [];
  const merged = mergeSkillSet(current, chosen);
  if (merged.length === 0) return null;
  const same = merged.length === current.length && merged.every((item, index) => normalizeAnswerText(item) === normalizeAnswerText(current[index]!));
  if (same) return "unchanged";
  saveCandidateFact(database, {
    candidateId,
    key,
    scope: GLOBAL,
    value: formatMultiSelectAnswer(merged),
    source: "user",
    sourceDetail: { kind: "remembered_answer", question: question.slice(0, 1_000) },
    confidence: 1,
    rememberedAt: new Date().toISOString()
  });
  return "saved";
}
