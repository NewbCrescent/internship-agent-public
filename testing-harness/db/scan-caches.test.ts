import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  deleteDiscoveryLinkHealth,
  listDiscoveryLinkHealth,
  pruneDiscoveryLinkHealth,
  readDiscoverySourceFetchState,
  readReceiptScanState,
  reserveDiscoveryFetch,
  saveDiscoveryLinkHealth,
  saveDiscoverySource,
  saveReceiptScanState
} from "@internship-agent/db";

/**
 * Track 221 (migration 0041) against disposable SQLite: the list-link health cache (upsert, failure counting, the
 * short-link row, slicing, delete, prune), a source's fetch state read before a reservation, and the per-mailbox
 * receipt scan state. Fictional links only.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-scan-caches-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

const LINK = "https://job-boards.greenhouse.io/kestrel/jobs/404";

describe("scan caches (migration 0041)", () => {
  it("creates both tables and the retry index; the kind CHECK refuses other values", () => {
    const database = disposableDatabase();
    const names = (database.prepare("SELECT name FROM sqlite_master WHERE name IN ('discovery_link_health', 'receipt_scan_state', 'discovery_link_health_retry_after') ORDER BY name").all() as Array<{ name: string }>)
      .map((row) => row.name);
    expect(names).toEqual(["discovery_link_health", "discovery_link_health_retry_after", "receipt_scan_state"]);
    expect(() => database.prepare("INSERT INTO discovery_link_health (link, kind, reason, checked_at, retry_after) VALUES (?, ?, ?, ?, ?)")
      .run(LINK, "gone", "HTTP 404", "2026-12-11T00:00:00.000Z", "2026-12-12T00:00:00.000Z")).toThrow(/CHECK/);
    database.close();
  });

  it("upserts link rows, counting consecutive failures and resetting on a short-link row; deletes and prunes", () => {
    const database = disposableDatabase();
    const first = saveDiscoveryLinkHealth(database, {
      link: LINK, kind: "unavailable", reason: "HTTP 404", resolvedUrl: null, checkedAt: "2026-12-11T00:00:00.000Z", retryAfter: "2026-12-12T00:00:00.000Z"
    });
    expect(first.failureCount).toBe(1);
    expect(saveDiscoveryLinkHealth(database, {
      link: LINK, kind: "transient", reason: "HTTP 429", resolvedUrl: null, checkedAt: "2026-12-12T01:00:00.000Z", retryAfter: "2026-12-12T01:30:00.000Z"
    }).failureCount).toBe(2);
    expect(saveDiscoveryLinkHealth(database, {
      link: LINK, kind: "short-link", reason: "short link followed", resolvedUrl: "https://job-boards.greenhouse.io/kestrel/jobs/1",
      checkedAt: "2026-12-12T02:00:00.000Z", retryAfter: "2026-12-13T02:00:00.000Z"
    }).failureCount).toBe(0);
    expect(saveDiscoveryLinkHealth(database, {
      link: LINK, kind: "unavailable", reason: "HTTP 410", resolvedUrl: null, checkedAt: "2026-12-13T03:00:00.000Z", retryAfter: "2026-12-14T03:00:00.000Z"
    }).failureCount).toBe(1);
    const long = "https://example.test/" + "a".repeat(2_500);
    const sliced = saveDiscoveryLinkHealth(database, {
      link: long, kind: "transient", reason: "x".repeat(400), resolvedUrl: long, checkedAt: "2026-12-11T00:00:00.000Z", retryAfter: "2026-12-11T00:30:00.000Z"
    });
    expect([sliced.link.length, sliced.reason.length, sliced.resolvedUrl?.length]).toEqual([2_000, 300, 2_000]);
    expect(listDiscoveryLinkHealth(database).map((row) => [row.link.slice(0, 30), row.kind, row.failureCount])).toEqual([
      ["https://example.test/aaaaaaaaa", "transient", 1],
      [LINK.slice(0, 30), "unavailable", 1]
    ]);
    expect(pruneDiscoveryLinkHealth(database, "2026-12-12T00:00:00.000Z")).toBe(1);
    expect(listDiscoveryLinkHealth(database).map((row) => row.link)).toEqual([LINK]);
    deleteDiscoveryLinkHealth(database, LINK);
    expect(listDiscoveryLinkHealth(database)).toEqual([]);
    database.close();
  });

  it("reads a source's creation and last fetch time, before and after a reservation", () => {
    const database = disposableDatabase();
    expect(readDiscoverySourceFetchState(database, "missing")).toBeNull();
    const source = saveDiscoverySource(database, { kind: "company-page", label: "Kestrel list", url: "https://github.com/SimplifyJobs/Summer2027-Internships", rateLimitPerMinute: 1 });
    const before = readDiscoverySourceFetchState(database, source.id);
    expect(before?.lastFetchedAt).toBeNull();
    expect(Number.isFinite(Date.parse(before!.createdAt))).toBe(true);
    reserveDiscoveryFetch(database, source.id, new Date("2026-12-11T07:00:00.000Z"));
    expect(readDiscoverySourceFetchState(database, source.id)?.lastFetchedAt).toBe("2026-12-11T07:00:00.000Z");
    database.close();
  });

  it("reads null for an unknown mailbox, then saves and upserts its receipt scan state", () => {
    const database = disposableDatabase();
    expect(readReceiptScanState(database, "0123abcd")).toBeNull();
    saveReceiptScanState(database, { mailboxKey: "0123abcd", uidValidity: "7", uidNext: 41, attemptsKey: "k1", scannedAt: "2026-12-11T07:00:00.000Z" });
    saveReceiptScanState(database, { mailboxKey: "0123abcd", uidValidity: "7", uidNext: 45, attemptsKey: "k2", scannedAt: "2026-12-11T07:06:00.000Z" });
    expect(readReceiptScanState(database, "0123abcd")).toEqual({
      mailboxKey: "0123abcd", uidValidity: "7", uidNext: 45, attemptsKey: "k2", scannedAt: "2026-12-11T07:06:00.000Z"
    });
    expect(database.prepare("SELECT COUNT(*) AS count FROM receipt_scan_state").get()).toEqual({ count: 1 });
    database.close();
  });
});
