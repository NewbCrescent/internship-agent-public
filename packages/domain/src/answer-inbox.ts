import { z } from "zod";

/**
 * (Track 110) The dashboard's answer inbox: one submission carries every
 * answer the candidate typed across held applications. Each answer names its
 * run and paused field; `once` keeps it for this application only (nothing is
 * saved for reuse). Answers are never logged.
 */
export const answerInboxAnswerSchema = z.object({
  runId: z.string().uuid(),
  fieldId: z.string().min(1).max(200),
  answer: z.string().max(4_000).refine((value) => value.trim() !== "", "The answer is empty."),
  once: z.boolean()
}).strict();

export const answerInboxSubmissionSchema = z.object({ answers: z.array(answerInboxAnswerSchema).min(1).max(1_000) }).strict();

export type AnswerInboxAnswer = z.infer<typeof answerInboxAnswerSchema>;

/** The inbox sidebar's sort keys: fewest questions left first (Track 218, the default), most recently updated run, or current AI fit. */
export const answerInboxSortSchema = z.enum(["release", "recent", "fit"]);

export type AnswerInboxSort = z.infer<typeof answerInboxSortSchema>;
