import type { DatabaseSync } from "node:sqlite";

/**
 * Track 221 (migration 0041): list links found unavailable ("unavailable", skipped for 24 hours), links that failed
 * for a passing reason ("transient", a short back-off), and list short links with the board link they led to
 * ("short-link"). Local only: links, short reasons, and times.
 */
export type DiscoveryLinkHealthKind = "unavailable" | "transient" | "short-link";
export type DiscoveryLinkHealth = {
  link: string; kind: DiscoveryLinkHealthKind; reason: string; resolvedUrl: string | null;
  failureCount: number; checkedAt: string; retryAfter: string;
};

type LinkHealthRow = {
  link: string; kind: DiscoveryLinkHealthKind; reason: string; resolved_url: string | null;
  failure_count: number; checked_at: string; retry_after: string;
};

const parseRow = (row: LinkHealthRow): DiscoveryLinkHealth => ({
  link: row.link, kind: row.kind, reason: row.reason, resolvedUrl: row.resolved_url,
  failureCount: Number(row.failure_count), checkedAt: row.checked_at, retryAfter: row.retry_after
});

export function listDiscoveryLinkHealth(database: DatabaseSync): DiscoveryLinkHealth[] {
  return (database.prepare("SELECT * FROM discovery_link_health ORDER BY link").all() as LinkHealthRow[]).map(parseRow);
}

/**
 * Upserts one link's row and returns it. A failure kind counts consecutive failures (one more than a previous failure
 * row, else 1); a short-link row counts none.
 */
export function saveDiscoveryLinkHealth(database: DatabaseSync, entry: Omit<DiscoveryLinkHealth, "failureCount">): DiscoveryLinkHealth {
  const link = entry.link.slice(0, 2000);
  const previous = database.prepare("SELECT kind, failure_count FROM discovery_link_health WHERE link = ?").get(link) as
    { kind: DiscoveryLinkHealthKind; failure_count: number } | undefined;
  const failureCount = entry.kind === "short-link" ? 0
    : previous && previous.kind !== "short-link" ? Number(previous.failure_count) + 1 : 1;
  const row: LinkHealthRow = {
    link, kind: entry.kind, reason: entry.reason.slice(0, 300), resolved_url: entry.resolvedUrl?.slice(0, 2000) ?? null,
    failure_count: failureCount, checked_at: entry.checkedAt, retry_after: entry.retryAfter
  };
  database.prepare(`INSERT INTO discovery_link_health (link, kind, reason, resolved_url, failure_count, checked_at, retry_after)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(link) DO UPDATE SET kind = excluded.kind, reason = excluded.reason,
      resolved_url = excluded.resolved_url, failure_count = excluded.failure_count, checked_at = excluded.checked_at,
      retry_after = excluded.retry_after`)
    .run(row.link, row.kind, row.reason, row.resolved_url, row.failure_count, row.checked_at, row.retry_after);
  return parseRow(row);
}

export function deleteDiscoveryLinkHealth(database: DatabaseSync, link: string): void {
  database.prepare("DELETE FROM discovery_link_health WHERE link = ?").run(link.slice(0, 2000));
}

/** Removes rows whose retry time is before `before`; returns how many. */
export function pruneDiscoveryLinkHealth(database: DatabaseSync, before: string): number {
  return Number(database.prepare("DELETE FROM discovery_link_health WHERE retry_after < ?").run(before).changes);
}

/** A discovery source's creation and last reserved fetch times, read before a fetch reserves a new one. */
export function readDiscoverySourceFetchState(database: DatabaseSync, sourceId: string): { createdAt: string; lastFetchedAt: string | null } | null {
  const row = database.prepare("SELECT created_at, last_fetched_at FROM discovery_sources WHERE id = ?").get(sourceId) as
    { created_at: string; last_fetched_at: string | null } | undefined;
  return row ? { createdAt: row.created_at, lastFetchedAt: row.last_fetched_at } : null;
}
