import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { defaultRoots, locate } from "./detect.ts";
import { exportAll } from "./export_all.ts";
import { DoctorInput, renderDoctor } from "./doctor.ts";
import { describeShape, parseArc, UnrecognizedSidebarError } from "./parse.ts";
import { serveUi } from "./serve.ts";
import { renderStats } from "./summary.ts";
import type { ArcLocation } from "./detect.ts";
import type { ArcTree } from "./types.ts";

const VERSION = "0.1.0";
const DEFAULT_PORT = 7373;

const USAGE = `ArcHarbor ${VERSION} — get your Arc browser data out, locally.

USAGE
  archarbor scan    [--arc-dir DIR]
  archarbor export  [--arc-dir DIR] [--out DIR] [--passwords] [--include-manual-archive]
  archarbor serve   [--arc-dir DIR] [--port N]
  archarbor doctor  [--arc-dir DIR]

COMMANDS
  scan    Report what is left of Arc on this computer. Writes nothing.
  doctor  Describe Arc's files by field names and counts, for bug reports. Reveals no links.
  export  Write bookmarks (one HTML per space), CSV, Markdown, JSON and history.
  serve   Open a local page to browse and download each space.

OPTIONS
  --arc-dir DIR              Folder holding StorableSidebar.json.
  --out DIR                  Export destination. Default: ./arc-export-<timestamp>
  --passwords                Also export saved passwords (macOS Keychain).
  --include-manual-archive   Also include tabs you closed yourself.
  --port N                   Port for serve. Default: ${DEFAULT_PORT}
  -h, --help                 Show this help.
  -V, --version              Show the version.

Arc was sunset on 2026-12-22. Its files stay on your disk; ArcHarbor reads them
without launching Arc and never uploads anything.`;

interface Options {
  arcDir?: string;
  out?: string;
  passwords: boolean;
  manualArchive: boolean;
  port: number;
}

type Parsed = { ok: true; options: Options } | { ok: false; message: string };

function parseOptions(argv: string[]): Parsed {
  const options: Options = {
    passwords: false,
    manualArchive: false,
    port: DEFAULT_PORT,
  };
  const known: Record<string, "flag" | "value"> = {
    "--arc-dir": "value",
    "--out": "value",
    "--port": "value",
    "--passwords": "flag",
    "--include-manual-archive": "flag",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const kind = known[name];
    if (!kind) return { ok: false, message: `Unknown option: ${arg}` };
    if (kind === "flag") {
      if (eq > 0) {
        return { ok: false, message: `${name} does not take a value` };
      }
      if (name === "--passwords") options.passwords = true;
      else options.manualArchive = true;
      continue;
    }
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined || value === "") {
      return { ok: false, message: `${name} needs a value` };
    }
    if (name === "--arc-dir") options.arcDir = value;
    else if (name === "--out") options.out = value;
    else {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        return {
          ok: false,
          message: `--port needs a number between 0 and 65535, got "${value}"`,
        };
      }
      options.port = port;
    }
  }
  return { ok: true, options };
}

function loadTree(
  sidebarPath: string,
  archivePath: string | null,
  manualArchive: boolean,
): ArcTree {
  const sidebar = JSON.parse(readFileSync(sidebarPath, "utf8"));
  const archive = archivePath
    ? JSON.parse(readFileSync(archivePath, "utf8"))
    : null;
  return parseArc(sidebar, archive, { includeManualArchive: manualArchive });
}

function notFound(arcDir?: string): string {
  const looked = arcDir
    ? arcDir
    : defaultRoots().join("\n  ") || "(could not determine a default location)";
  return [
    "No Arc data found. Looked in:",
    `  ${looked}`,
    "",
    "Point ArcHarbor at the folder that holds StorableSidebar.json with --arc-dir.",
    "  macOS:   ~/Library/Application Support/Arc",
    "  Windows: %LOCALAPPDATA%\\Packages\\TheBrowserCompany.Arc_<id>\\LocalCache\\Local\\Arc",
  ].join("\n");
}

/** Describe the files even when parsing fails, so a report is possible either way. */
function runDoctor(location: ArcLocation | null, arcDir?: string): number {
  const input: DoctorInput = {
    version: VERSION,
    location,
    lookedIn: arcDir ?? defaultRoots().join(", "),
    shape: null,
    tree: null,
    error: null,
  };
  if (location) {
    input.sidebarBytes = statSync(location.sidebar).size;
    if (location.archive) input.archiveBytes = statSync(location.archive).size;
    try {
      const sidebar = JSON.parse(readFileSync(location.sidebar, "utf8"));
      const archive = location.archive
        ? JSON.parse(readFileSync(location.archive, "utf8"))
        : null;
      input.shape = describeShape(sidebar, archive);
      input.tree = parseArc(sidebar, archive);
    } catch (err) {
      input.error = err instanceof Error ? err.message : String(err);
    }
  }
  console.log(renderDoctor(input));
  return input.tree ? 0 : 1;
}

function stamp(): string {
  return new Date().toISOString().replace(/:/g, "").replace(/\.\d+Z$/, "")
    .replace("T", "-");
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "-h" || command === "--help") {
    console.log(USAGE);
    return 0;
  }
  if (command === "-V" || command === "--version") {
    console.log(VERSION);
    return 0;
  }
  if (
    command !== "scan" && command !== "export" && command !== "serve" &&
    command !== "doctor"
  ) {
    console.error(`Unknown command: ${command}\n\n${USAGE}`);
    return 2;
  }
  const parsed = parseOptions(rest);
  if (!parsed.ok) {
    console.error(`${parsed.message}\n\n${USAGE}`);
    return 2;
  }
  const options = parsed.options;

  const location = locate(options.arcDir);
  if (command === "doctor") return runDoctor(location, options.arcDir);
  if (!location) {
    console.error(notFound(options.arcDir));
    return 1;
  }
  let tree: ArcTree;
  try {
    tree = loadTree(location.sidebar, location.archive, options.manualArchive);
  } catch (err) {
    if (err instanceof UnrecognizedSidebarError || err instanceof SyntaxError) {
      console.error(
        `${err.message}\nArc may have stored things differently in your build. Please report this with the Arc version you had installed.`,
      );
      return 1;
    }
    throw err;
  }
  console.log(renderStats(location, tree));

  if (command === "scan") return 0;

  if (command === "serve") {
    const port = serveUi(location, tree, new Date(), options.port);
    console.log(
      `\nOpen http://127.0.0.1:${port} in a browser. Press Ctrl+C to stop.`,
    );
    return 0;
  }

  const outDir = options.out ?? join(Deno.cwd(), `arc-export-${stamp()}`);
  const result = await exportAll(location, tree, {
    outDir,
    passwords: options.passwords,
    topSitesLimit: 100,
  });
  console.log(
    `\nWrote ${result.files.length} file${
      result.files.length === 1 ? "" : "s"
    } to ${outDir}`,
  );
  for (const file of result.files) console.log(`  ${file}`);
  for (const warning of result.warnings) console.warn(`  warning: ${warning}`);
  return 0;
}

if (import.meta.main) {
  const code = await main(Deno.args);
  if (code !== 0) Deno.exit(code);
}
