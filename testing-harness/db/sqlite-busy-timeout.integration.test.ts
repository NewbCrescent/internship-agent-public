import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { afterEach, describe, expect, it } from "vitest";

import * as db from "@internship-agent/db";

const temporaryDirectories: string[] = [];
const originalDataDir = process.env.INTERNSHIP_AGENT_DATA_DIR;

function createTempDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-busy-timeout-"));
  temporaryDirectories.push(directory);
  process.env.INTERNSHIP_AGENT_DATA_DIR = directory;
  return directory;
}

afterEach(() => {
  if (originalDataDir === undefined) delete process.env.INTERNSHIP_AGENT_DATA_DIR;
  else process.env.INTERNSHIP_AGENT_DATA_DIR = originalDataDir;
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

type WorkerLockOptions = {
  sqlPrefix: string;
  lockStatement: "BEGIN IMMEDIATE;" | "BEGIN EXCLUSIVE;";
  holdMs: number;
};

async function holdWorkerLockAndRun<T>(
  dbPath: string,
  options: WorkerLockOptions,
  fn: () => T
): Promise<T> {
  const worker = new Worker(
    `
      const { DatabaseSync } = require("node:sqlite");
      const { parentPort, workerData } = require("node:worker_threads");
      const database = new DatabaseSync(workerData.dbPath, { timeout: 0 });
      try {
        if (workerData.sqlPrefix) database.exec(workerData.sqlPrefix);
        database.exec(workerData.lockStatement);
        parentPort.postMessage("locked");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.holdMs);
        database.exec("COMMIT;");
      } finally {
        database.close();
      }
    `,
    {
      eval: true,
      workerData: {
        dbPath,
        sqlPrefix: options.sqlPrefix,
        lockStatement: options.lockStatement,
        holdMs: options.holdMs
      }
    }
  );

  let workerError: unknown = null;
  const exitPromise = new Promise<number>((resolve) => {
    worker.on("error", (error) => {
      workerError = error;
    });
    worker.on("exit", (code) => {
      resolve(code);
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onMessage = (message: unknown) => {
      if (message === "locked") {
        cleanup();
        resolve();
      }
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onExit = (code: number) => {
      cleanup();
      reject(new Error(`Worker exited before acquiring lock (code ${code}).`));
    };
    const cleanup = () => {
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
    };
    worker.on("message", onMessage);
    worker.on("error", onError);
    worker.on("exit", onExit);
  });

  let result: T | undefined;
  let callbackError: unknown;
  let threw = false;
  try {
    result = fn();
  } catch (error) {
    callbackError = error;
    threw = true;
  }

  const exitCode = await exitPromise;
  if (workerError !== null) {
    throw workerError;
  }
  expect(exitCode).toBe(0);
  if (threw) {
    throw callbackError;
  }
  return result as T;
}

async function holdExclusiveLockAndRun<T>(dbPath: string, fn: () => T): Promise<T> {
  return holdWorkerLockAndRun(
    dbPath,
    {
      sqlPrefix: "PRAGMA journal_mode = DELETE;",
      lockStatement: "BEGIN EXCLUSIVE;",
      holdMs: 200
    },
    fn
  );
}

describe("workspace SQLite busy timeout", () => {
  it("exports WORKSPACE_SQLITE_BUSY_TIMEOUT_MS and configures 5000 ms PRAGMA busy_timeout on workspace connections", () => {
    createTempDataDir();
    expect((db as Record<string, unknown>).WORKSPACE_SQLITE_BUSY_TIMEOUT_MS).toBe(5_000);

    const demoPath = db.resolveProfileDatabasePath("demo");
    const rw = db.createDatabase(demoPath);
    try {
      db.saveCandidate(rw, db.LOCAL_CANDIDATE_ID, { fullName: "Jordan Rivera" });
      expect(rw.prepare("PRAGMA busy_timeout").get()).toEqual({ timeout: 5_000 });
    } finally {
      rw.close();
    }

    const ro = db.openProfileDatabaseReadOnly("demo");
    try {
      expect(ro.prepare("PRAGMA busy_timeout").get()).toEqual({ timeout: 5_000 });
    } finally {
      ro.close();
    }

    const audit = db.openApplicationAuditDatabase("demo");
    try {
      expect(audit.prepare("PRAGMA busy_timeout").get()).toEqual({ timeout: 5_000 });
    } finally {
      audit.close();
    }
  });

  it("waits out brief WAL writer contention in createDatabase and completes a write", async () => {
    const directory = createTempDataDir();
    const dbPath = join(directory, "wal-contention.sqlite");

    const seeded = db.createDatabase(dbPath);
    try {
      db.saveCandidate(seeded, db.LOCAL_CANDIDATE_ID, { fullName: "Initial Candidate" });
    } finally {
      seeded.close();
    }

    const updated = await holdWorkerLockAndRun(
      dbPath,
      {
        sqlPrefix: "",
        lockStatement: "BEGIN IMMEDIATE;",
        holdMs: 250
      },
      () => {
        const connection = db.createDatabase(dbPath);
        try {
          db.saveCandidate(connection, db.LOCAL_CANDIDATE_ID, { fullName: "Updated Candidate" });
          return db.getCandidate(connection, db.LOCAL_CANDIDATE_ID);
        } finally {
          connection.close();
        }
      }
    );

    expect(updated?.fullName).toBe("Updated Candidate");
  });

  it("waits out brief exclusive lock contention on openProfileDatabaseReadOnly and openApplicationAuditDatabase", async () => {
    createTempDataDir();
    const demoPath = db.resolveProfileDatabasePath("demo");

    const seeded = db.createDatabase(demoPath);
    try {
      db.saveCandidate(seeded, db.LOCAL_CANDIDATE_ID, { fullName: "Readonly Candidate" });
    } finally {
      seeded.close();
    }

    const fromProfileReadOnly = await holdExclusiveLockAndRun(demoPath, () => {
      const connection = db.openProfileDatabaseReadOnly("demo");
      try {
        return db.getCandidate(connection, db.LOCAL_CANDIDATE_ID);
      } finally {
        connection.close();
      }
    });
    expect(fromProfileReadOnly?.fullName).toBe("Readonly Candidate");

    const fromAuditReadOnly = await holdExclusiveLockAndRun(demoPath, () => {
      const connection = db.openApplicationAuditDatabase("demo");
      try {
        return db.getCandidate(connection, db.LOCAL_CANDIDATE_ID);
      } finally {
        connection.close();
      }
    });
    expect(fromAuditReadOnly?.fullName).toBe("Readonly Candidate");
  });

  it("preserves non-blocking timeout: 0 semantics on acquireApplicationHoldDeliveryLock", () => {
    const directory = createTempDataDir();
    const lockPath = join(directory, "delivery.lock.sqlite");

    const releaseFirst = db.acquireApplicationHoldDeliveryLock(lockPath);
    expect(releaseFirst).not.toBeNull();
    try {
      const startedAt = Date.now();
      const second = db.acquireApplicationHoldDeliveryLock(lockPath);
      const elapsedMs = Date.now() - startedAt;
      expect(second).toBeNull();
      expect(elapsedMs).toBeLessThan(200);
    } finally {
      releaseFirst?.();
    }

    const releaseAfter = db.acquireApplicationHoldDeliveryLock(lockPath);
    expect(releaseAfter).not.toBeNull();
    releaseAfter?.();
  });
});
