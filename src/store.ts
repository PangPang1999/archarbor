import type { LicenseProvider } from "./license.ts";

/**
 * The store that sells ArcHarbor licenses. `null` keeps every feature free.
 *
 * To start charging, fill both values. They are public: a store address and an
 * organisation id. No secret belongs here or anywhere in this repository.
 *
 * Turning it on is two edits, not one. The compiled binaries may only reach the
 * addresses in `--allow-net` in deno.json, and that list is loopback only on
 * purpose: while this is `null`, the program cannot open a connection to the
 * internet even if it wanted to. So when you set a provider here, also add its
 * host there, and say so in the release notes. The three legal pages under
 * docs/ (terms, refunds, privacy) describe the store without naming it; name it
 * there too, and link its privacy policy.
 *
 * Dodo Payments:
 *   { kind: "dodo", apiBase: "https://live.dodopayments.com" }
 * Polar:
 *   { kind: "polar", apiBase: "https://api.polar.sh", organizationId: "<Settings → Identifiers>", benefitId: "<optional>" }
 */
export const LICENSE_PROVIDER: LicenseProvider | null = null;
/** Where a license is bought; printed whenever a locked feature is requested. */
export const STORE_URL: string | null = null;
