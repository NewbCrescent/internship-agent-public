import type { DatabaseSync } from "node:sqlite";

import { getCurrentFact } from "@internship-agent/db";
import {
  candidateFactKeySchema,
  COURSEWORK_FACT_KEY,
  DERIVED_STANDARD_KEYS,
  factScopeSchema,
  scopeKey,
  SKILL_SET_FACT_KEYS,
  type FactScope,
  type FillDecision
} from "@internship-agent/domain";

/**
 * (Track 169) A held run's saved fill decision whose saved fact was removed since the run paused (the candidate's
 * relative-in-government answer, revoked on 2026-12-05, had already filled eight held runs). Continuing must not
 * replay such an answer: the caller plans the field again with today's answers.
 */

/** A decision basis's scope key back to its scope; null unless it round-trips through scopeKey to the same string. */
function scopeOf(key: string): FactScope | null {
  let candidate: unknown;
  if (key === "global") candidate = { kind: "global" };
  else if (key.startsWith("channel:")) candidate = { kind: "application_channel", channel: key.slice("channel:".length) };
  else if (key.startsWith("country:")) candidate = { kind: "country", code: key.slice("country:".length) };
  else if (key.startsWith("location:")) candidate = { kind: "location", name: key.slice("location:".length) };
  else if (key.startsWith("company:")) candidate = { kind: "company", name: key.slice("company:".length) };
  else return null;
  const parsed = factScopeSchema.safeParse(candidate);
  if (!parsed.success || scopeKey(parsed.data) !== key) return null;
  return parsed.data;
}

/**
 * True only for a fill, choose, or check decision whose basis is a stored candidate fact (never a built answer,
 * coursework, or a skill set) that no longer exists for its key and scope (revoked or missing). A superseded fact that
 * still exists with a new value is not detected. Callers exclude fields whose answer came from an answered pause: such
 * a decision carries a fact basis even when nothing was saved (an answer given once), and the candidate's answer wins.
 */
export function revokedFactDecision(database: DatabaseSync, candidateId: string, decision: FillDecision): boolean {
  if (decision.action !== "fill" && decision.action !== "choose" && decision.action !== "check") return false;
  const basis = decision.basis;
  if (basis?.kind !== "fact") return false;
  const key = candidateFactKeySchema.safeParse(basis.key);
  if (!key.success) return false;
  if (DERIVED_STANDARD_KEYS.has(key.data) || key.data === COURSEWORK_FACT_KEY || SKILL_SET_FACT_KEYS.has(key.data)) return false;
  const scope = scopeOf(basis.scope);
  if (!scope) return false;
  return getCurrentFact(database, candidateId, key.data, scope) === null;
}
