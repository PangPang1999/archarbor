import { DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface HistoryRow {
  url: string;
  title: string;
  visitCount: number;
  typedCount: number;
  /** ISO 8601, or null when Arc never recorded a visit time. */
  lastVisit: string | null;
}

/** Microseconds between 1601-01-01 and 1970-01-01; Chromium records wall-clock time from the former. */
const CHROMIUM_EPOCH_OFFSET_US = 11644473600000000n;

/** Accepts the decimal text a `CAST(… AS TEXT)` returns, or a number / bigint. */
export function chromiumTimeToIso(value: unknown): string | null {
  if (typeof value === "string") {
    if (!/^\d+$/.test(value)) return null;
    value = BigInt(value);
  }
  if (typeof value !== "number" && typeof value !== "bigint") return null;
  const us = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
  if (us <= 0n) return null;
  const ms = Number((us - CHROMIUM_EPOCH_OFFSET_US) / 1000n);
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15
    ? new Date(ms).toISOString()
    : null;
}

/**
 * Opens a throwaway copy so the original — possibly locked, and owned by an app
 * that no longer runs — is never touched.
 */
export function openCopy<T>(
  source: string,
  copiedName: string,
  use: (copy: string) => T,
): T {
  const dir = mkdtempSync(join(tmpdir(), "archarbor-"));
  try {
    const copy = join(dir, copiedName);
    copyFileSync(source, copy);
    return use(copy);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function readHistory(historyPath: string): HistoryRow[] {
  return openCopy(historyPath, "History", (copy) => {
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      const rows = db
        .prepare(
          "SELECT url, title, visit_count, typed_count, CAST(last_visit_time AS TEXT) AS last_visit_time FROM urls ORDER BY visit_count DESC, last_visit_time DESC",
        )
        .all();
      return rows.map((r) => {
        const row = r as Record<string, unknown>;
        return {
          url: String(row.url ?? ""),
          title: String(row.title ?? ""),
          visitCount: Number(row.visit_count ?? 0),
          typedCount: Number(row.typed_count ?? 0),
          lastVisit: chromiumTimeToIso(row.last_visit_time),
        };
      });
    } finally {
      db.close();
    }
  });
}
