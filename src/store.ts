import type { LicenseProvider } from "./license.ts";

/**
 * The store that sells ArcHarbor licenses. `null` keeps every feature free.
 *
 * To start charging, fill both values. They are public: a store address and an
 * organisation id. No secret belongs here or anywhere in this repository.
 *
 * Dodo Payments:
 *   { kind: "dodo", apiBase: "https://live.dodopayments.com" }
 * Polar:
 *   { kind: "polar", apiBase: "https://api.polar.sh", organizationId: "<Settings → Identifiers>", benefitId: "<optional>" }
 */
export const LICENSE_PROVIDER: LicenseProvider | null = null;
/** Where a license is bought; printed whenever a locked feature is requested. */
export const STORE_URL: string | null = null;
