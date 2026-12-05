import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase,
  getProfileDatabase,
  listResumeEntries,
  LOCAL_CANDIDATE_ID,
  resolveProfileDataDirectory
} from "@internship-agent/db";
import { workspaceProfileSchema, type ResumeEntry, type WorkspaceProfile } from "@internship-agent/domain";
import { ZodError } from "zod";

import { acquirePipelineLock } from "./pipeline-lock";
import { editResumeEntry } from "./resume-entry-service";

/**
 * (Track 169) `pnpm profile:entries`: lists the candidate's resume entries, and sets an experience entry's role as a
 * new approved revision (the dashboard Resume page's edit, through the same service, editResumeEntry) without the
 * dashboard. Everything else on the entry stays as saved, including whether it prints on the resume and whether it is
 * in the application work history. The save runs under the workspace's pipeline lock (a revision bumps the AI-fit
 * context version, which would make in-flight fit saves fail). The candidate, 2026-12-05, about the current job's
 * title: "dont' put co-founder", "put what I put in my resume", "as the title".
 */

export type ProfileEntriesDeps = {
  open(profile: WorkspaceProfile): DatabaseSync;
  close(profile: WorkspaceProfile): void;
  log(line: string): void;
  /** Takes the workspace's pipeline lock; returns its release function. */
  lock(profile: WorkspaceProfile): () => void;
};

const USAGE = "Usage: pnpm profile:entries --profile real|demo [--list | --entry <id or 8+ character prefix> --role \"<role>\" [--dry-run]]";

type ParsedArgs = { profile: WorkspaceProfile; entry: string | null; role: string | null; dryRun: boolean };

function parseArgs(argv: string[]): ParsedArgs | null {
  let profile: string | null = null;
  let entry: string | null = null;
  let role: string | null = null;
  let list = false;
  let dryRun = false;
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (seen.has(arg)) return null;
    seen.add(arg);
    if (arg === "--profile") {
      profile = argv[++index] ?? null;
      if (profile === null) return null;
    } else if (arg === "--entry") {
      entry = argv[++index] ?? null;
      if (entry === null) return null;
    } else if (arg === "--role") {
      role = argv[++index] ?? null;
      if (role === null) return null;
    } else if (arg === "--list") list = true;
    else if (arg === "--dry-run") dryRun = true;
    else return null;
  }
  if ((entry === null) !== (role === null)) return null;
  if (list && entry !== null) return null;
  if (dryRun && entry === null) return null;
  // An empty role would clear the role (the content schema turns "" into null), so it is a usage error.
  if (role !== null && role.trim() === "") return null;
  if (entry !== null && entry.trim() === "") return null;
  const parsed = workspaceProfileSchema.safeParse(profile);
  return parsed.success ? { profile: parsed.data, entry: entry?.trim() ?? null, role: role?.trim() ?? null, dryRun } : null;
}

function clip(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function ref(id: string): string {
  return id.slice(0, 8);
}

function datesOf(entry: ResumeEntry): string {
  if (entry.current.isCurrent) return "current";
  const { startMonth, endMonth } = entry.current;
  if (!startMonth && !endMonth) return "no dates";
  return `${startMonth ?? "?"}–${endMonth ?? "?"}`;
}

/** One entry as `pnpm profile:entries --list` prints it. */
export function entryLine(entry: ResumeEntry): string {
  const role = entry.current.role ? ` role "${clip(entry.current.role)}"` : "";
  const parts = [
    datesOf(entry),
    entry.current.reviewStatus === "APPROVED" ? "approved" : "pending",
    entry.onResume ? "on resume" : "off resume",
    ...(entry.section === "experience" ? [entry.inWorkHistory ? "in work history" : "not in work history"] : [])
  ];
  return `${ref(entry.id)} ${entry.section} "${clip(entry.current.title)}"${role} (${parts.join("; ")})`;
}

/** Active entries matching a full id or a hex prefix of at least 8 characters (case-insensitive). */
function matching(entries: readonly ResumeEntry[], typed: string): ResumeEntry[] {
  const wanted = typed.toLowerCase();
  if (wanted.length < 8 || !/^[0-9a-f-]+$/.test(wanted)) return [];
  return entries.filter((entry) => entry.id.toLowerCase() === wanted || entry.id.toLowerCase().startsWith(wanted));
}

function activeEntries(database: DatabaseSync): ResumeEntry[] {
  return listResumeEntries(database, LOCAL_CANDIDATE_ID).filter((entry) => !entry.archivedAt);
}

/** Why the entry's role cannot be set, or null. */
function refusal(found: ResumeEntry[], typed: string): string | null {
  if (found.length === 0) return `No active resume entry matches "${clip(typed, 40)}".`;
  if (found.length > 1) return `Several entries match "${clip(typed, 40)}"; give more characters.`;
  const entry = found[0]!;
  if (entry.section !== "experience") return "Only experience entries carry a role.";
  if (entry.current.reviewStatus === "PENDING") return "The entry's current revision waits for your approval on the Resume page; approve it first.";
  return null;
}

export async function runProfileEntries(argv: string[], deps: Partial<ProfileEntriesDeps> = {}): Promise<number> {
  const io: ProfileEntriesDeps = {
    open: deps.open ?? getProfileDatabase,
    close: deps.close ?? closeProfileDatabase,
    log: deps.log ?? ((line) => console.log(line)),
    lock: deps.lock ?? ((profile) => acquirePipelineLock(resolveProfileDataDirectory(profile)))
  };
  const args = parseArgs(argv);
  if (!args) {
    io.log(USAGE);
    return 2;
  }
  const database = io.open(args.profile);
  try {
    if (args.entry === null || args.role === null) {
      const entries = activeEntries(database);
      if (entries.length === 0) io.log("No active resume entries.");
      for (const entry of entries) io.log(entryLine(entry));
      return 0;
    }
    const typed = args.entry;
    const newRole = args.role;
    const found = matching(activeEntries(database), typed);
    const refused = refusal(found, typed);
    if (refused) {
      io.log(refused);
      return 1;
    }
    const entry = found[0]!;
    const oldRole = entry.current.role ?? "";
    if (oldRole === newRole) {
      io.log(`unchanged ${ref(entry.id)} role`);
      return 0;
    }
    if (args.dryRun) {
      io.log(`would change ${ref(entry.id)} "${clip(entry.current.title)}" role "${clip(oldRole)}" → "${clip(newRole)}"`);
      return 0;
    }
    let release: (() => void) | null = null;
    try {
      release = io.lock(args.profile);
    } catch (error) {
      io.log(`Not saved: ${error instanceof Error ? error.message : "the pipeline lock could not be taken."}`);
      return 1;
    }
    try {
      // Re-read under the lock; the entry may have changed meanwhile.
      const again = matching(activeEntries(database), entry.id);
      const stillRefused = refusal(again, typed);
      if (stillRefused) {
        io.log(stillRefused);
        return 1;
      }
      const current = again[0]!.current;
      let revised: ResumeEntry;
      try {
        revised = editResumeEntry(entry.id, {
          title: current.title,
          role: newRole,
          linkLabel: current.linkLabel,
          linkUrl: current.linkUrl,
          location: current.location,
          dateText: current.dateText,
          startMonth: current.startMonth,
          endMonth: current.endMonth,
          isCurrent: current.isCurrent,
          bullets: current.bullets
        }, { database });
      } catch (error) {
        io.log(error instanceof ZodError ? "The role is longer than 160 characters." : "Not saved: the entry could not be revised.");
        return 1;
      }
      io.log(`changed ${ref(entry.id)} "${clip(current.title)}" role "${clip(current.role ?? "")}" → "${clip(newRole)}" (new approved revision ${ref(revised.current.id)}; on-resume and work-history choices unchanged)`);
      return 0;
    } finally {
      release?.();
    }
  } finally {
    io.close(args.profile);
  }
}
