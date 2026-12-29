/**
 * Checks what the compiled binaries are allowed to do by reading the permission
 * list Deno embeds in each one — not by trusting deno.json, and certainly not
 * by trusting a comment.
 *
 * The README and the landing page say "this build cannot open a connection to
 * the internet". This script is where that is checked, at the end of every
 * `deno task package`.
 *
 * The policy: loopback only, for the local page. Nothing else, ever — ArcHarbor
 * is free and has nothing to phone home about.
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

const declared = declaredInTasks();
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
    if (!LOOPBACK.includes(host)) {
      fail(`may reach ${host}, which is not loopback`);
    }
  }
}

if (failures > 0) {
  console.error(`\npermissions: ${failures} problem(s)`);
  Deno.exit(1);
}
console.log(
  "permissions: ok — loopback only; no binary may reach the internet",
);
