import type { DatabaseSync } from "node:sqlite";

/**
 * Track 221 (migration 0041): one mailbox's UIDVALIDITY and UIDNEXT at its last complete receipt check, with a hash of
 * the attempts it checked. The key is a hash; no address or mail content is stored.
 */
export type ReceiptScanState = { mailboxKey: string; uidValidity: string; uidNext: number; attemptsKey: string; scannedAt: string };

export function readReceiptScanState(database: DatabaseSync, mailboxKey: string): ReceiptScanState | null {
  const row = database.prepare("SELECT * FROM receipt_scan_state WHERE mailbox_key = ?").get(mailboxKey) as
    { mailbox_key: string; uid_validity: string; uid_next: number; attempts_key: string; scanned_at: string } | undefined;
  return row ? {
    mailboxKey: row.mailbox_key, uidValidity: row.uid_validity, uidNext: Number(row.uid_next),
    attemptsKey: row.attempts_key, scannedAt: row.scanned_at
  } : null;
}

export function saveReceiptScanState(database: DatabaseSync, state: ReceiptScanState): void {
  database.prepare(`INSERT INTO receipt_scan_state (mailbox_key, uid_validity, uid_next, attempts_key, scanned_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(mailbox_key) DO UPDATE SET uid_validity = excluded.uid_validity,
      uid_next = excluded.uid_next, attempts_key = excluded.attempts_key, scanned_at = excluded.scanned_at`)
    .run(state.mailboxKey, state.uidValidity, state.uidNext, state.attemptsKey, state.scannedAt);
}
