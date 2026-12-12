// Track 221: dead list-link caching, the receipt scan that reads only new mail, and per-phase pass timing register here (sidecar, after Track 223), so no shared description string or test-list line is edited.
export const descriptions = {
  "pipeline-pass": "Track 221: the Timing line (discovery with deferred analysis, lists, boards, and the recently unavailable list links skipped; span re-check, runs, receipts with what the receipt step did, board, pass) after the Board line, its timing in pipeline-status.json, and the Receipts lines for a check that read only new mail and one skipped with no new mail.",
  "discovery-contracts": "Track 221: a listed link that answered 404 is not fetched again for 24 hours and then once more, a 429 or timeout waits 30 minutes, a missing DNS name counts as unavailable while a temporary DNS failure does not, a link that comes back is un-cached at once, a new list's first fetch reads no cache, cached links are trace decision cached-unavailable with their own list note, Vansh short links are remembered for 24 hours (a known posting behind one costs no request or scan slot), a list whose every row is cached is an ordinary empty check, and the failure classes and settings parse.",
  "bulk-discovery-run": "Track 221: through a list source check, a dead link is recorded in discovery_link_health and not fetched again within 24 hours, then once more, and a list added within the last 24 hours reads every link on its first fetch.",
  "sqlite-persistence": "Track 221: migration 0041 creates discovery_link_health and receipt_scan_state, with the link-kind CHECK, failure counting, slicing, delete, prune, a source's fetch state, and the receipt scan state upsert."
};
export const suites = [
  {
    id: "receipt-scan-skip",
    features: ["outcomes", "jobs"],
    tier: "local",
    script: "test:agent:receipt-scan",
    requires: ["node", "pnpm", "node-sqlite"],
    network: "none",
    mutation: "local-temporary",
    timeoutMs: 45_000,
    reportPrefixes: [],
    description: "Track 221: the pass's receipt check against a disposable workspace and an in-memory read-only mailbox (no IMAP, no Gmail): with no new mail since a complete check that covered every pending possible submission it opens the mailbox, reads only UIDVALIDITY and UIDNEXT, reads no header or body, and records nothing (the stored check and hold events unchanged); new mail alone is read from the stored UIDNEXT on, and a receipt in it confirms the run as a full read would; a new attempt, a later single-run result (truncated, or another checked time), a UIDVALIDITY change, and INTERNSHIP_AGENT_RECEIPT_SCAN=full read the whole window; an unreachable mailbox records nothing and saves no state; the mailbox key is a hash, never the address; planReceiptScan and the attempts key as pure tables."
  }
];
