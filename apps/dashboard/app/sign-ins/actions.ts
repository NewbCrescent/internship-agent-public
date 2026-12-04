"use server";

import { revalidatePath } from "next/cache";

import { closeSignInSession, SignInSessionRefused, startSignInSession, type SignInSessionView } from "@internship-agent/agent";
import { signInSessionCloseSchema, signInSessionStartSchema } from "@internship-agent/domain";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export type SignInStartResult = { status: "started"; session: SignInSessionView } | { status: "error"; message: string };
export type SignInCloseResult = { status: "closed" } | { status: "error"; message: string };

/** (Track 155) Starts a sign-in session for a host held by a sign-in-choices stop; never throws. */
export async function startSignInSessionAction(input: unknown): Promise<SignInStartResult> {
  const parsed = signInSessionStartSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "The site could not be read; nothing started." };
  try {
    const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
    const session = startSignInSession(parsed.data.host, { database, dataDir });
    revalidatePath("/sign-ins");
    return { status: "started", session };
  } catch (error) {
    if (error instanceof SignInSessionRefused) return { status: "error", message: error.message };
    const text = (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 300);
    return { status: "error", message: `The sign-in could not start: ${text}` };
  }
}

/** (Track 155) Done on an open session (recorded by its last read of the page) or Cancel on a waiting one. */
export async function closeSignInSessionAction(input: unknown): Promise<SignInCloseResult> {
  const parsed = signInSessionCloseSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "The session could not be read." };
  if (!closeSignInSession(parsed.data.session)) return { status: "error", message: "That session is not open any more." };
  revalidatePath("/sign-ins");
  return { status: "closed" };
}
