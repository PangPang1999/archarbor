/**
 * Checks what the compiled binaries are allowed to do by reading the permission
 * list Deno embeds in each one — not by trusting deno.json, and certainly not
 * by trusting a comment.
 *
 * The README and the landing page say "this build cannot open a connection to
 * the internet". This script is where that is checked, at the end of every
 * `deno task package`.
 *
 * The policy: loopback only, for the local page — plus the store's host, and
 * only once a store is set in src/store.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import manifest from "../deno.json" with { type: "json" };

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
const dist = fileURLToPath(new URL("../dist", import.meta.url));
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

interface Embedded {
  permissions: { allow_net: string[]; allow_run: string[] };
  app_version: string;
}

/** The list is one line of JSON, starting with `{"argv":[`. */
function embeddedIn(path: string): Embedded {
  const text = readFileSync(path).toString("latin1");
  const start = text.indexOf('{"argv":[');
  if (start < 0) throw new Error(`${path}: no embedded metadata found`);
  // Binary bytes follow the JSON on the same line, so find its closing brace.
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end < 0) throw new Error(`${path}: embedded metadata is unterminated`);
  try {
    return JSON.parse(text.slice(start, end));
  } catch (err) {
    throw new Error(
      `${path}: could not read the embedded metadata (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
}

/** Each compile command in deno.json: its output name, and what it allows. */
function declaredInTasks(): Record<string, { net: string[]; run: string[] }> {
  const out: Record<string, { net: string[]; run: string[] }> = {};
  const tasks = manifest.tasks as Record<string, string>;
  const command =
    /--allow-net=([^\s]+)\s+--allow-run=([^\s]+)\s+--output dist\/([^\s]+)/g;
  for (const definition of Object.values(tasks)) {
    for (const match of definition.matchAll(command)) {
      out[match[3]] = { net: match[1].split(","), run: match[2].split(",") };
    }
  }
  return out;
}

/** The hosts a configured store lives on; empty while no store is set. */
function storeHosts(): string[] {
  const source = readFileSync("src/store.ts", "utf8");
  const at = source.indexOf("export const LICENSE_PROVIDER");
  if (at < 0) throw new Error("src/store.ts: LICENSE_PROVIDER not found");
  // The statement is either `… = null;` or an object literal ending in `};`.
  const end = source.indexOf("};", at);
  const statement = source.slice(at, end < 0 ? at + 80 : end + 2);
  if (/=\s*null;/.test(statement)) return [];
  return [...statement.matchAll(/apiBase:\s*"https?:\/\/([^"/]+)/g)].map((m) =>
    m[1]
  );
}

const declared = declaredInTasks();
const store = storeHosts();
const allowed = [...LOOPBACK, ...store];
let failures = 0;

for (const name of readdirSync(dist).sort()) {
  if (name === "SHA256SUMS.txt") continue;
  const path = join(dist, name);
  const fail = (problem: string) => {
    failures++;
    console.error(`FAIL ${name}: ${problem}`);
  };
  let embedded: Embedded;
  try {
    embedded = embeddedIn(path);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
    continue;
  }
  const { allow_net: net, allow_run: run } = embedded.permissions;
  console.log(
    `${name}  net=[${net.join(",")}]  run=[${
      run.join(",")
    }]  version=${embedded.app_version}`,
  );
  if (embedded.app_version !== manifest.version) {
    fail(
      `built as ${embedded.app_version}, deno.json says ${manifest.version}`,
    );
  }
  const expected = declared[name];
  if (!expected) fail("no compile command in deno.json produces this file");
  else if (!same(net, expected.net)) {
    fail(
      `net list differs from deno.json: [${net.join(",")}] vs [${
        expected.net.join(",")
      }]`,
    );
  } else if (!same(run, expected.run)) {
    fail(
      `run list differs from deno.json: [${run.join(",")}] vs [${
        expected.run.join(",")
      }]`,
    );
  }
  for (const host of net) {
    if (!allowed.includes(host)) {
      fail(
        `may reach ${host}, which is neither loopback nor the configured store`,
      );
    }
  }
  // The other half of the same mistake: a store is set, but the binary cannot reach it.
  for (const host of store) {
    if (!net.includes(host)) {
      fail(
        `the store is configured at ${host}, but this binary may not reach it`,
      );
    }
  }
}

if (failures > 0) {
  console.error(`\npermissions: ${failures} problem(s)`);
  Deno.exit(1);
}
console.log(
  store.length === 0
    ? "permissions: ok — loopback only; no store is configured, so no binary may reach the internet"
    : `permissions: ok — loopback plus the store (${store.join(", ")})`,
);
