"use server";

import { revalidatePath } from "next/cache";

import { cancelCaptchaSession, CaptchaSessionRefused, startCaptchaSession, type CaptchaSessionView } from "@internship-agent/agent";
import { captchaSessionCancelSchema, captchaSessionStartSchema } from "@internship-agent/domain";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export type CaptchaStartResult = { status: "started"; session: CaptchaSessionView } | { status: "error"; message: string };
export type CaptchaCancelResult = { status: "cancelled" } | { status: "error"; message: string };

/** (Track 113) Starts a CAPTCHA session for a held application; never throws. */
export async function startCaptchaSessionAction(input: unknown): Promise<CaptchaStartResult> {
  const parsed = captchaSessionStartSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "The application could not be read; nothing started." };
  try {
    const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
    const session = startCaptchaSession(parsed.data.jobId, { database, dataDir });
    revalidatePath("/captchas");
    return { status: "started", session };
  } catch (error) {
    if (error instanceof CaptchaSessionRefused) return { status: "error", message: error.message };
    const text = (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 300);
    return { status: "error", message: `The session could not start: ${text}` };
  }
}

/** (Track 113) Cancels the open CAPTCHA session; the application is held as before. */
export async function cancelCaptchaSessionAction(input: unknown): Promise<CaptchaCancelResult> {
  const parsed = captchaSessionCancelSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "The session could not be read." };
  if (!cancelCaptchaSession(parsed.data.session)) return { status: "error", message: "That session is not open any more." };
  revalidatePath("/captchas");
  return { status: "cancelled" };
}
