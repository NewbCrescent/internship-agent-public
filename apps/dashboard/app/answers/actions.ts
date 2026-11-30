"use server";

import { revalidatePath } from "next/cache";

import { submitInboxAnswers, type AnswerInboxSubmitResult } from "@internship-agent/agent";
import { answerInboxSubmissionSchema } from "@internship-agent/domain";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

/**
 * (Track 110) Submits every answer typed in the answer inbox at once, through
 * the same service as `pnpm run:answer`. Never throws and never logs an answer.
 */
export async function submitInboxAnswersAction(input: unknown): Promise<AnswerInboxSubmitResult> {
  const parsed = answerInboxSubmissionSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "The answers could not be read; nothing was submitted." };
  try {
    const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
    const result = await submitInboxAnswers(parsed.data.answers, { database, dataDir });
    if (result.status === "done") {
      revalidatePath("/answers");
      revalidatePath("/applications");
      revalidatePath("/");
    }
    return result;
  } catch (error) {
    return { status: "error", message: `Submitting failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}` };
  }
}
