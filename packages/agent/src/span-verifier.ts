import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { recordModelInvocation, type ModelInvocationRecord } from "@internship-agent/db";

import type { ModelProvider, ModelTask } from "./model/provider";

/**
 * (Track 160) The independent verifier of span answering: a second model call that sees only each question, its kind
 * and offered options, the proposed answer, and the basis items the answer cites (no posting, no other saved
 * information), and must agree. A disagreement, an unsure verdict, a missing verdict, or any failure sends the
 * question to the candidate. One call per review batch, tier cheap, recorded in model_invocations (failures too).
 * (Track 166) Two different verdicts for the same item count as unsure; a repeated identical verdict counts once.
 */

export const SPAN_VERIFY_TASK: ModelTask = "application.span_verify";

export const SPAN_VERIFY_INSTRUCTIONS = [
  "You check proposed answers to internship application questions.",
  "For each item you see only the question, its kind and offered options, the proposed answer, and the saved items it cites.",
  "Agree only when the cited items alone prove the proposed answer to the question exactly as asked: every part of a question joined by 'and' must be proven; dates and places must match exactly; a broader or narrower role, school, or time does not count (a tutor at a tutoring company is not a university teaching assistant).",
  "Something missing from the cited items never proves No.",
  "A list of the candidate's jobs, even a complete one, never proves No about how a job ended, agreements signed, contractor work, an industry, or an employer's clients.",
  "Answer disagree when they do not prove it, unsure when you cannot tell.",
  "Return JSON {\"verdicts\":[{\"id\":string,\"verdict\":\"agree\"|\"disagree\"|\"unsure\"}]}, one per item."
].join("\n");

export const spanVerifyOutputSchema = z.object({
  verdicts: z.array(z.object({ id: z.string().max(10), verdict: z.enum(["agree", "disagree", "unsure"]) })).max(60)
});

export type SpanVerdict = "agree" | "disagree" | "unsure";

export type SpanVerifyItem = {
  id: string;
  question: string;
  kind: string;
  options: string[];
  answer: string;
  cited: Array<{ id: string; text: string }>;
};

/**
 * Verdicts by item id for one batch; every item gets one (a missing verdict or a failure is "unsure"; (Track 166) two
 * different verdicts for the same item are "unsure", a repeated identical verdict counts once).
 */
export type SpanVerifier = (jobId: string, items: readonly SpanVerifyItem[]) => Promise<Map<string, SpanVerdict>>;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The verifier's input for one batch; pure. Only the items' own question, options, answer, and cited texts. */
export function buildSpanVerifyInput(items: readonly SpanVerifyItem[]): string {
  return JSON.stringify({
    items: items.map((item) => ({
      id: item.id,
      question: clip(item.question, 1500),
      kind: item.kind,
      options: item.options.slice(0, 50).map((option) => clip(option, 120)),
      answer: item.answer,
      cited: item.cited.map((entry) => ({ id: entry.id, text: entry.text }))
    }))
  });
}

export function createSpanVerifier(deps: {
  provider: ModelProvider;
  database: DatabaseSync;
  /** Where the cost row goes; default recordModelInvocation on the database. */
  record?: (row: ModelInvocationRecord) => void;
}): SpanVerifier {
  const record = deps.record ?? ((row: ModelInvocationRecord) => { recordModelInvocation(deps.database, row); });
  return async (jobId, items) => {
    const verdicts = new Map<string, SpanVerdict>(items.map((item) => [item.id, "unsure"]));
    if (items.length === 0) return verdicts;
    try {
      const result = await deps.provider.complete({
        task: SPAN_VERIFY_TASK, tier: "cheap", jobId, instructions: SPAN_VERIFY_INSTRUCTIONS, input: buildSpanVerifyInput(items),
        schema: spanVerifyOutputSchema, maxOutputTokens: 3000, reasoningEffort: "low"
      });
      record({
        task: SPAN_VERIFY_TASK, tier: "cheap", model: result.model, jobId, inputTokens: result.inputTokens,
        outputTokens: result.outputTokens, durationMs: result.durationMs, outcome: "succeeded"
      });
      const given = new Map<string, SpanVerdict>();
      const conflicted = new Set<string>();
      for (const entry of result.value.verdicts) {
        if (!verdicts.has(entry.id)) continue;
        const earlier = given.get(entry.id);
        if (earlier === undefined) given.set(entry.id, entry.verdict);
        else if (earlier !== entry.verdict) conflicted.add(entry.id);
      }
      for (const [id, verdict] of given) verdicts.set(id, conflicted.has(id) ? "unsure" : verdict);
    } catch {
      record({ task: SPAN_VERIFY_TASK, tier: "cheap", model: "unavailable", jobId, inputTokens: 0, outputTokens: 0, durationMs: 0, outcome: "failed" });
    }
    return verdicts;
  };
}
