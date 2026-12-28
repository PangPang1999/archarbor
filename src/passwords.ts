import { DatabaseSync } from "node:sqlite";
import { csvField } from "./export/csv.ts";
import { chromiumTimeToIso, openCopy } from "./history.ts";

export interface LoginRow {
  originUrl: string;
  username: string;
  /** null when the row could not be decrypted (unexpected prefix or wrong key). */
  password: string | null;
  created: string | null;
}

/** Keychain service Arc uses for its Chromium "Safe Storage" secret. */
export const SAFE_STORAGE_SERVICE = "Arc Safe Storage";
/** Lets you paste the secret from Keychain Access instead of granting the `security` tool access. */
export const SAFE_STORAGE_PASSWORD_ENV = "HARBOR_ARC_SAFE_STORAGE_PASSWORD";

/** Ask the macOS Keychain for Arc's Safe Storage secret. macOS shows one permission prompt. */
export async function readSafeStoragePassword(
  env: (name: string) => string | undefined = Deno.env.get,
): Promise<string> {
  const override = env(SAFE_STORAGE_PASSWORD_ENV);
  if (override) return override;
  if (Deno.build.os !== "darwin") {
    throw new Error(
      "Password export is macOS-only for now; Windows uses app-bound encryption.",
    );
  }
  const attempts = [
    ["find-generic-password", "-s", SAFE_STORAGE_SERVICE, "-a", "Arc", "-w"],
    ["find-generic-password", "-s", SAFE_STORAGE_SERVICE, "-w"],
  ];
  for (const args of attempts) {
    const { success, stdout } = await new Deno.Command("security", {
      args,
      stdout: "piped",
      stderr: "null",
    }).output();
    if (success) return new TextDecoder().decode(stdout).trim();
  }
  throw new Error(
    `Could not read "${SAFE_STORAGE_SERVICE}" from the Keychain. Open Keychain Access, copy that item's password, and pass it via ${SAFE_STORAGE_PASSWORD_ENV}.`,
  );
}

/** Chromium derives its 128-bit AES key from the Safe Storage secret: PBKDF2-HMAC-SHA1, 1003 rounds. */
export async function deriveStorageKey(secret: string): Promise<CryptoKey> {
  const bytes = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    bytes.encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: bytes.encode("saltysalt"),
      iterations: 1003,
      hash: "SHA-1",
    },
    material,
    128,
  );
  return crypto.subtle.importKey("raw", bits, { name: "AES-CBC" }, false, [
    "decrypt",
  ]);
}

/** v10 blobs are AES-128-CBC with a fixed IV of spaces and PKCS#7 padding. */
export async function decryptValue(
  blob: Uint8Array,
  key: CryptoKey,
): Promise<string | null> {
  if (blob.length < 3 || new TextDecoder().decode(blob.slice(0, 3)) !== "v10") {
    return null;
  }
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-CBC", iv: new Uint8Array(16).fill(0x20) },
      key,
      blob.slice(3),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** Chrome's password-import format; Firefox and Edge read it too. */
export function loginsCsv(rows: LoginRow[]): string {
  const header = "name,url,username,password,note";
  return [
    header,
    ...rows.map((r) =>
      [
        r.originUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
        r.originUrl,
        r.username,
        r.password ?? "",
        "",
      ]
        .map(csvField)
        .join(",")
    ),
  ].join("\r\n") + "\r\n";
}

/** Reads `logins` from a throwaway copy of Login Data, then decrypts in memory. */
export async function readLogins(
  loginDataPath: string,
  key: CryptoKey,
): Promise<LoginRow[]> {
  const raw = openCopy(loginDataPath, "Login Data", (copy) => {
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      return db
        .prepare(
          "SELECT origin_url, username_value, password_value, CAST(date_created AS TEXT) AS date_created FROM logins WHERE blacklisted_by_user = 0 ORDER BY origin_url",
        )
        .all() as Array<Record<string, unknown>>;
    } finally {
      db.close();
    }
  });
  const rows: LoginRow[] = [];
  for (const row of raw) {
    const blob = row.password_value;
    rows.push({
      originUrl: String(row.origin_url ?? ""),
      username: String(row.username_value ?? ""),
      password: blob instanceof Uint8Array
        ? await decryptValue(blob, key)
        : null,
      created: chromiumTimeToIso(row.date_created),
    });
  }
  return rows;
}
