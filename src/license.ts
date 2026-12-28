/**
 * Paid-feature unlock. Nothing in this file is a secret: both stores expose a
 * public validation endpoint made for desktop software, so the binary carries
 * only a store address and a public organisation id.
 *
 * Set up the store, then fill in `src/store.ts`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type LicenseProvider =
  | { kind: "dodo"; apiBase: string }
  | {
    kind: "polar";
    apiBase: string;
    organizationId: string;
    benefitId?: string;
  };

export interface Receipt {
  key: string;
  store: LicenseProvider["kind"];
  /** ISO date of the last successful check against the store. */
  verifiedAt: string;
}

export type LicenseStatus =
  | { unlocked: true; basis: "free" | "receipt" | "rechecked" }
  | {
    unlocked: false;
    basis: "no-receipt" | "invalid" | "unreachable";
    detail: string;
  };

/** A receipt at most this old is trusted without asking the store. */
export const RECEIPT_TRUST_DAYS = 30;
/** Beyond this, the store must be reached before the feature unlocks again. */
export const RECEIPT_MAX_OFFLINE_DAYS = 90;

const REQUEST_TIMEOUT_MS = 8000;

function configDir(): string {
  const base = Deno.env.get("APPDATA") ??
    (Deno.env.get("XDG_CONFIG_HOME") ??
      join(Deno.env.get("HOME") ?? Deno.cwd(), ".config"));
  return join(base, "archarbor");
}

function licenseFilePath(): string {
  return join(configDir(), "license.json");
}

export function readReceipt(): Receipt | null {
  const path = licenseFilePath();
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Receipt>;
    const store = parsed.store;
    return typeof parsed.key === "string" &&
        (store === "dodo" || store === "polar") &&
        typeof parsed.verifiedAt === "string"
      ? { key: parsed.key, store, verifiedAt: parsed.verifiedAt }
      : null;
  } catch {
    return null;
  }
}

export function writeReceipt(receipt: Receipt): void {
  mkdirSync(configDir(), { recursive: true });
  // Owner-only: the key is what the customer paid for.
  writeFileSync(licenseFilePath(), JSON.stringify(receipt, null, 2) + "\n", {
    mode: 0o600,
  });
}

/** Enough of the key to recognise it, not enough to use it. */
export function maskKey(key: string): string {
  return key.length <= 8
    ? "•".repeat(key.length)
    : `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export type CheckResult =
  | { outcome: "valid" }
  | { outcome: "invalid"; detail: string }
  | { outcome: "error"; detail: string };

/** Asks the store whether a key is good. `fetchImpl` is injectable so this can be exercised offline. */
export async function verifyKey(
  provider: LicenseProvider,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CheckResult> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    if (provider.kind === "dodo") {
      response = await fetchImpl(`${provider.apiBase}/licenses/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ license_key: key }),
        signal,
      });
    } else {
      response = await fetchImpl(
        `${provider.apiBase}/v1/customer-portal/license-keys/validate`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "polar-version": "2026-10",
          },
          body: JSON.stringify({
            key,
            organization_id: provider.organizationId,
            ...(provider.benefitId ? { benefit_id: provider.benefitId } : {}),
          }),
          signal,
        },
      );
    }
    // Both stores answer 404 for a key that is unknown, revoked, disabled or expired.
    if (response.status === 404) {
      return {
        outcome: "invalid",
        detail: "the store does not know this key, or it is revoked or expired",
      };
    }
    if (response.status !== 200) {
      return {
        outcome: "error",
        detail: `the store answered ${response.status}`,
      };
    }
    if (provider.kind === "dodo") {
      const body = await response.json() as { valid?: boolean };
      return body.valid === true ? { outcome: "valid" } : {
        outcome: "invalid",
        detail: "the store says this key is not valid",
      };
    }
    return { outcome: "valid" };
  } catch (err) {
    return {
      outcome: "error",
      detail: `could not reach the store (${
        err instanceof Error ? err.message : String(err)
      })`,
    };
  }
}

const ageInDays = (iso: string, now: number) =>
  (now - Date.parse(iso)) / 86_400_000;

/**
 * Whether the paid feature may run. A fresh receipt is trusted as-is; an ageing
 * one is re-checked against the store when that is possible.
 */
export async function checkLicense(
  provider: LicenseProvider | null,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<LicenseStatus> {
  if (provider === null) return { unlocked: true, basis: "free" };
  const receipt = readReceipt();
  if (!receipt || receipt.store !== provider.kind) {
    return { unlocked: false, basis: "no-receipt", detail: "" };
  }
  const age = ageInDays(receipt.verifiedAt, now);
  if (age <= RECEIPT_TRUST_DAYS) return { unlocked: true, basis: "receipt" };
  const check = await verifyKey(provider, receipt.key, fetchImpl);
  if (check.outcome === "valid") {
    writeReceipt({ ...receipt, verifiedAt: new Date(now).toISOString() });
    return { unlocked: true, basis: "rechecked" };
  }
  if (check.outcome === "invalid") {
    return { unlocked: false, basis: "invalid", detail: check.detail };
  }
  // Unreachable: keep honouring the receipt for a while, so a trip does not lock people out.
  return age <= RECEIPT_MAX_OFFLINE_DAYS
    ? { unlocked: true, basis: "receipt" }
    : { unlocked: false, basis: "unreachable", detail: check.detail };
}

/** Checks a key with the store and remembers it if it is good. */
export async function unlock(
  provider: LicenseProvider,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LicenseStatus> {
  const check = await verifyKey(provider, key, fetchImpl);
  if (check.outcome !== "valid") {
    return {
      unlocked: false,
      basis: check.outcome === "invalid" ? "invalid" : "unreachable",
      detail: check.detail,
    };
  }
  writeReceipt({
    key,
    store: provider.kind,
    verifiedAt: new Date().toISOString(),
  });
  return { unlocked: true, basis: "rechecked" };
}
