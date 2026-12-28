import { isAbsolute, join, resolve } from "node:path";
import { type ArcLocation, homeDir } from "./detect.ts";
import { bookmarksHtml } from "./export/bookmarks.ts";
import { combinedRoots, countTabs, spaceLabel } from "./export/common.ts";
import { tabsCsv } from "./export/csv.ts";
import { tabsMarkdown } from "./export/markdown.ts";
import { slugify, uniqueStems } from "./export/slugs.ts";
import { exportAll, type ExportResult } from "./export_all.ts";
import { checkLicense, type LicenseProvider } from "./license.ts";
import type { ArcNode, ArcTree } from "./types.ts";

export interface ServeOptions {
  port: number;
  /** Where the page's export form sends files unless the user changes it. */
  defaultOutDir: string;
  /** The store that sells licenses; `null` while everything is free. */
  provider: LicenseProvider | null;
  storeUrl: string | null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(
    /"/g,
    "&quot;",
  );

const STYLE = `
:root { color-scheme: light dark; --bg: #ffffff; --fg: #1b1f24; --muted: #5b6470; --line: rgba(127,127,127,.35); --field: #ffffff; --accent: #1f5fd0; --on-accent: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --bg: #14171b; --fg: #e8eaed; --muted: #9aa3ad; --line: rgba(255,255,255,.22); --field: #1c2026; --accent: #8ab4ff; --on-accent: #0e1116; } }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 46rem; padding: 2rem 1.25rem 4rem; background: var(--bg); color: var(--fg); font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
h1 { font-size: 1.5rem; margin: 0 0 .25rem; color: var(--fg); }
h2 { font-size: 1.1rem; margin: 1.75rem 0 .5rem; display: flex; align-items: baseline; gap: .6rem; color: var(--fg); }
h2 small { font-weight: 400; color: var(--muted); font-size: .85rem; }
p, li, summary { color: var(--fg); }
.muted { color: var(--muted); }
nav a { display: inline-block; margin-right: 1rem; }
form { border: 1px solid var(--line); border-radius: 8px; padding: .9rem 1rem; margin: 1.25rem 0 0; display: grid; gap: .6rem; }
label { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; }
input[type=text] { flex: 1 1 16rem; font: inherit; padding: .35rem .5rem; border: 1px solid var(--line); border-radius: 6px; background: var(--field); color: var(--fg); }
button { justify-self: start; font: inherit; font-weight: 600; padding: .5rem 1.1rem; border-radius: 6px; border: 1px solid var(--accent); background: var(--accent); color: var(--on-accent); cursor: pointer; }
details { border: 1px solid var(--line); border-radius: 6px; padding: .35rem .9rem; }
summary { cursor: pointer; }
ul { list-style: none; padding-left: 1.1rem; }
ul ul { padding-left: 1.1rem; }
li.folder > span { font-weight: 600; }
a { color: var(--accent); }
code { font: 14px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
`.trim();

const shell = (title: string, body: string) =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;

const html = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

function list(nodes: ArcNode[]): string {
  const items = nodes.map((n) =>
    n.kind === "tab"
      ? `<li><a href="${esc(n.url)}">${esc(n.title)}</a></li>`
      : `<li class="folder"><span>${esc(n.title)}</span>${
        list(n.children)
      }</li>`
  );
  return items.length ? `<ul>${items.join("")}</ul>` : "";
}

type WithToken = (path: string) => string;

function page(
  location: ArcLocation,
  tree: ArcTree,
  withToken: WithToken,
  opts: ServeOptions,
): string {
  const paid = opts.provider !== null;
  const stems = uniqueStems(tree.spaces.map((s) => spaceLabel(s)));
  const sections = tree.spaces
    .map((space, i) => {
      const file = `${stems[i]}.html`;
      const n = countTabs(space.children);
      return `<section>
  <h2>${esc(spaceLabel(space))}<small>${n} link${
        n === 1 ? "" : "s"
      }</small></h2>
  <p><a href="${
        withToken(`/dl/space/${encodeURIComponent(space.id)}.html`)
      }" download="${esc(file)}">Download bookmarks for this space</a></p>
  <details><summary>Browse</summary>${list(space.children)}</details>
</section>`;
    })
    .join("\n");
  return shell(
    "ArcHarbor — your Arc data",
    `<h1>Your Arc data</h1>
<p class="muted">Read from ${
      esc(location.root)
    }. Nothing leaves this computer.</p>
<p class="muted">${tree.stats.spaces} spaces · ${tree.stats.tabs} links · ${tree.stats.folders} folders</p>
<form method="post" action="${withToken("/export")}">
  <label>Export everything to
    <input type="text" name="out" value="${
      esc(opts.defaultOutDir)
    }" spellcheck="false"></label>
  <label><input type="checkbox" name="passwords" value="1">
    Also saved passwords (macOS only; written as plain-text CSV)${
      paid ? " — the paid feature" : ""
    }</label>
  <button type="submit">Export</button>
</form>
<nav>
  <a href="${
      withToken("/dl/all-spaces.html")
    }" download="all-spaces.html">All spaces (bookmarks)</a>
  <a href="${withToken("/dl/tabs.csv")}" download="tabs.csv">CSV</a>
  <a href="${withToken("/dl/tabs.md")}" download="tabs.md">Markdown</a>
  <a href="${withToken("/dl/spaces.json")}" download="spaces.json">JSON</a>
</nav>
${sections}`,
  );
}

function donePage(result: ExportResult, withToken: WithToken): string {
  const warnings = result.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
  return shell(
    "ArcHarbor — export done",
    `<h1>Export done</h1>
<p>Wrote ${result.files.length} file${
      result.files.length === 1 ? "" : "s"
    } to <code>${esc(result.outDir)}</code>.</p>
<ul>${result.files.map((f) => `<li><code>${esc(f)}</code></li>`).join("")}</ul>
${warnings ? `<h2>Warnings</h2><ul>${warnings}</ul>` : ""}
<p>Import the files in <code>bookmarks/</code> through your new browser's bookmark manager.
Chrome and Safari take one Space per file, from <code>bookmarks/per-space/</code>.</p>
<p><a href="${withToken("/")}">Back</a></p>`,
  );
}

const download = (name: string, type: string, body: string) =>
  new Response(body, {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${name}"`,
    },
  });

/** `~` and relative paths are taken relative to the home folder, as a double-clicked run has no useful cwd. */
function resolveOutDir(raw: string): string {
  const home = homeDir();
  const expanded = raw === "~"
    ? home
    : /^~[/\\]/.test(raw)
    ? join(home, raw.slice(2))
    : raw;
  return isAbsolute(expanded) ? expanded : resolve(home, expanded);
}

async function exportFromForm(
  req: Request,
  location: ArcLocation,
  tree: ArcTree,
  withToken: WithToken,
  opts: ServeOptions,
): Promise<Response> {
  const form = await req.formData();
  const passwords = form.get("passwords") === "1";
  const raw = String(form.get("out") ?? "").trim();
  if (!raw) {
    return html(
      shell(
        "ArcHarbor — export",
        `<h1>Export</h1><p>Choose a folder to export to.</p><p><a href="${
          withToken("/")
        }">Back</a></p>`,
      ),
      400,
    );
  }
  if (passwords && opts.provider !== null) {
    const status = await checkLicense(opts.provider);
    if (!status.unlocked) {
      const store = opts.storeUrl
        ? `Buy a license (one time): <a href="${esc(opts.storeUrl)}">${
          esc(opts.storeUrl)
        }</a><br>`
        : "";
      return html(
        shell(
          "ArcHarbor — needs a license",
          `<h1>Saved passwords need a license</h1>
<p>Exporting saved passwords is the one paid feature; everything else is free.</p>
<p>${store}Then run <code>archarbor unlock --key YOUR_KEY</code> and try again.</p>
<p class="muted">${status.basis === "no-receipt" ? "" : esc(status.detail)}</p>
<p><a href="${withToken("/")}">Back</a></p>`,
        ),
        402,
      );
    }
  }
  try {
    const result = await exportAll(location, tree, {
      outDir: resolveOutDir(raw),
      passwords,
      topSitesLimit: 100,
    });
    return html(donePage(result, withToken));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return html(
      shell(
        "ArcHarbor — export failed",
        `<h1>Export failed</h1><p>${esc(message)}</p><p><a href="${
          withToken("/")
        }">Back</a></p>`,
      ),
      500,
    );
  }
}

/**
 * Local page: browse each Space, download bookmarks, export everything with one click.
 *
 * It is bound to loopback and answers only to whoever saw the link printed in the
 * terminal — a per-run token in the URL, plus a loopback Host header so that DNS
 * rebinding cannot lend a web page the token. That matters because the export form
 * can write saved passwords to disk.
 */
export function serveUi(
  location: ArcLocation,
  tree: ArcTree,
  exportedAt: Date,
  opts: ServeOptions,
): { port: number; url: string } {
  const token = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const withToken: WithToken = (path) =>
    `${path}${path.includes("?") ? "&" : "?"}t=${token}`;

  const server = Deno.serve(
    { hostname: "127.0.0.1", port: opts.port },
    (req) => {
      const url = new URL(req.url);
      const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
      const loopback = host === "127.0.0.1" || host === "localhost" ||
        host === "[::1]";
      if (!loopback || url.searchParams.get("t") !== token) {
        return new Response(
          "Forbidden. Open the link ArcHarbor printed in the terminal.",
          {
            status: 403,
            headers: { "content-type": "text/plain; charset=utf-8" },
          },
        );
      }
      const path = url.pathname;
      if (path === "/" && req.method === "GET") {
        return html(page(location, tree, withToken, opts));
      }
      if (path === "/export" && req.method === "POST") {
        return exportFromForm(req, location, tree, withToken, opts);
      }
      if (req.method !== "GET") {
        return new Response("Method not allowed", { status: 405 });
      }
      if (path === "/dl/all-spaces.html") {
        return download(
          "all-spaces.html",
          "text/html; charset=utf-8",
          bookmarksHtml("Arc bookmarks", combinedRoots(tree)),
        );
      }
      if (path === "/dl/tabs.csv") {
        return download("tabs.csv", "text/csv; charset=utf-8", tabsCsv(tree));
      }
      if (path === "/dl/tabs.md") {
        return download(
          "tabs.md",
          "text/markdown; charset=utf-8",
          tabsMarkdown(tree, exportedAt),
        );
      }
      if (path === "/dl/spaces.json") {
        const { stats: _stats, ...rest } = tree;
        return download(
          "spaces.json",
          "application/json",
          JSON.stringify(rest, null, 2),
        );
      }
      const space = path.match(/^\/dl\/space\/(.+)\.html$/);
      const match = space && tree.spaces.find((s) => s.id === space[1]);
      if (match) {
        return download(
          `${slugify(spaceLabel(match))}.html`,
          "text/html; charset=utf-8",
          bookmarksHtml(spaceLabel(match), [{
            title: spaceLabel(match),
            children: match.children,
          }]),
        );
      }
      return new Response("Not found", { status: 404 });
    },
  );
  const port = (server.addr as Deno.NetAddr).port;
  return { port, url: withToken(`http://127.0.0.1:${port}/`) };
}
