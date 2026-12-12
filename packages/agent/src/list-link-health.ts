import type { DatabaseSync } from "node:sqlite";

import {
  deleteDiscoveryLinkHealth, listDiscoveryLinkHealth, pruneDiscoveryLinkHealth, saveDiscoveryLinkHealth, type DiscoveryLinkHealth
} from "@internship-agent/db";

/** Track 221: a list link found unavailable is not fetched again for this long, then retried once. */
export const UNAVAILABLE_LINK_TTL_MS = 24 * 60 * 60 * 1000;
/** Track 221: a list link that failed for a passing reason (timeout, 5xx, 429, other statuses) waits this long. */
export const TRANSIENT_LINK_BACKOFF_MS = 30 * 60 * 1000;
/** A source the candidate added this long ago or less is read without the cache on its first fetch. */
export const NEW_SOURCE_GRACE_MS = 24 * 60 * 60 * 1000;
/** Expired rows older than this are pruned when a cache is opened. */
export const LINK_HEALTH_PRUNE_MS = 7 * 24 * 60 * 60 * 1000;

export type LinkHealthSettings = { unavailableMs: number; transientMs: number };

function wholeNumber(raw: string | undefined, max: number): number | null {
  const value = raw?.trim() ?? "";
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return parsed <= max ? parsed : null;
}

/**
 * INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS: whole hours 0–168 (default 24; 0 turns the skip off);
 * INTERNSHIP_AGENT_LINK_RETRY_MINUTES: whole minutes 0–1440 (default 30; 0 turns the transient back-off off); anything else is the default.
 */
export function linkHealthSettings(env: Record<string, string | undefined> = process.env): LinkHealthSettings {
  const hours = wholeNumber(env.INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS, 168);
  const minutes = wholeNumber(env.INTERNSHIP_AGENT_LINK_RETRY_MINUTES, 1440);
  return {
    unavailableMs: hours === null ? UNAVAILABLE_LINK_TTL_MS : hours * 60 * 60 * 1000,
    transientMs: minutes === null ? TRANSIENT_LINK_BACKOFF_MS : minutes * 60 * 1000
  };
}

export type LinkFailureKind = "unavailable" | "transient";

/** The code's own classifications of a posting that is closed or cannot be read; they do not pass with time. */
const UNAVAILABLE_REASONS: ReadonlySet<string> = new Set([
  "closed, unlisted, or without a description", "no usable posting URL", "description too short", "description too long",
  "no schema.org JobPosting data", "the posting's validThrough date has passed", "no public Greenhouse board found for the company",
  "redirected away from the posting's site", "not an HTML page", "too many redirects", "response too large"
]);

/** Whether the error, or any error in its `cause` chain (at most 5 deep), says the DNS name does not exist. */
function dnsNameMissing(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current && typeof current === "object"; depth += 1) {
    if ((current as { code?: unknown }).code === "ENOTFOUND") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * "unavailable" (skipped 24 hours): a DNS name that does not exist, HTTP 404 or 410, or one of the code's own
 * closed/unavailable reasons. Everything else is "transient" (a short back-off): 429, 5xx, 408, timeouts, failed
 * requests, unreadable answers, and every other status such as 403 or 401.
 */
export function classifyLinkFailure(reason: string, error?: unknown): LinkFailureKind {
  if (error !== undefined && dnsNameMissing(error)) return "unavailable";
  if (/^HTTP (404|410)$/.test(reason)) return "unavailable";
  return UNAVAILABLE_REASONS.has(reason) ? "unavailable" : "transient";
}

export type ListLinkCache = {
  /** Non-null when the link is skipped this check: why, for the trace. */
  skipReason(link: string): string | null;
  /** The board link a list short link led to, while that is cached. */
  shortLink(link: string): string | null;
  recordFailure(link: string, kind: LinkFailureKind, reason: string, resolvedUrl?: string | null): void;
  /** The link resolved: a direct link's row is removed at once; a short link keeps (or regains) its short-link row. */
  recordResolved(link: string, shortLinkTarget: string | null): void;
  recordShortLink(link: string, target: string): void;
};

/**
 * The cache over rows already read. `readsAllowed: false` (a candidate-added list's first fetch) skips nothing and
 * reads no short link, while failures are still recorded. A failing write never stops discovery.
 */
export function memoryListLinkCache(input: {
  entries: readonly DiscoveryLinkHealth[]; now: Date; settings: LinkHealthSettings; readsAllowed?: boolean;
  persist?: { save(entry: Omit<DiscoveryLinkHealth, "failureCount">): void; remove(link: string): void };
}): ListLinkCache {
  const rows = new Map<string, Omit<DiscoveryLinkHealth, "failureCount">>(input.entries.map((entry) => [entry.link, entry]));
  const nowMs = input.now.getTime();
  const reads = input.readsAllowed !== false;
  const live = (row: { retryAfter: string } | undefined): boolean => row !== undefined && Date.parse(row.retryAfter) > nowMs;
  const save = (entry: Omit<DiscoveryLinkHealth, "failureCount">) => {
    rows.set(entry.link, entry);
    try { input.persist?.save(entry); } catch { /* a cache write never stops discovery */ }
  };
  const recordShortLink = (link: string, target: string) => save({
    link, kind: "short-link", reason: "short link followed", resolvedUrl: target,
    checkedAt: input.now.toISOString(), retryAfter: new Date(nowMs + input.settings.unavailableMs).toISOString()
  });
  return {
    skipReason(link) {
      if (!reads) return null;
      const row = rows.get(link);
      if (!row || row.kind === "short-link" || !live(row)) return null;
      return row.kind === "unavailable"
        ? `found unavailable at ${row.checkedAt} (${row.reason}); not fetched again before ${row.retryAfter}`
        : `failed at ${row.checkedAt} (${row.reason}); not fetched again before ${row.retryAfter}`;
    },
    shortLink(link) {
      if (!reads) return null;
      const row = rows.get(link);
      return row?.kind === "short-link" && live(row) ? row.resolvedUrl : null;
    },
    recordFailure(link, kind, reason, resolvedUrl) {
      save({
        link, kind, reason, resolvedUrl: resolvedUrl ?? rows.get(link)?.resolvedUrl ?? null,
        checkedAt: input.now.toISOString(),
        retryAfter: new Date(nowMs + (kind === "unavailable" ? input.settings.unavailableMs : input.settings.transientMs)).toISOString()
      });
    },
    recordResolved(link, shortLinkTarget) {
      if (shortLinkTarget !== null) { recordShortLink(link, shortLinkTarget); return; }
      if (!rows.delete(link)) return;
      try { input.persist?.remove(link); } catch { /* a cache write never stops discovery */ }
    },
    recordShortLink
  };
}

/** The workspace's cache: expired rows older than a week are pruned, then every row is loaded. */
export function workspaceListLinkCache(
  database: DatabaseSync, options: { now: Date; readsAllowed: boolean; settings?: LinkHealthSettings }
): ListLinkCache {
  try { pruneDiscoveryLinkHealth(database, new Date(options.now.getTime() - LINK_HEALTH_PRUNE_MS).toISOString()); }
  catch { /* pruning never stops discovery */ }
  return memoryListLinkCache({
    entries: listDiscoveryLinkHealth(database), now: options.now, settings: options.settings ?? linkHealthSettings(),
    readsAllowed: options.readsAllowed,
    persist: { save: (entry) => { saveDiscoveryLinkHealth(database, entry); }, remove: (link) => deleteDiscoveryLinkHealth(database, link) }
  });
}

/** A source added within the last 24 hours that has never been fetched: its first fetch reads no cache. */
export function newSourceFirstFetch(state: { createdAt: string; lastFetchedAt: string | null } | null, now: Date): boolean {
  if (!state || state.lastFetchedAt !== null) return false;
  const age = now.getTime() - Date.parse(state.createdAt);
  return age >= 0 && age < NEW_SOURCE_GRACE_MS;
}
