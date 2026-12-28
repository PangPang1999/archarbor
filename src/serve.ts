import type { ArcLocation } from "./detect.ts";
import { bookmarksHtml } from "./export/bookmarks.ts";
import { countTabs, spaceLabel } from "./export/common.ts";
import { tabsCsv } from "./export/csv.ts";
import { tabsMarkdown } from "./export/markdown.ts";
import { slugify, uniqueStems } from "./export/slugs.ts";
import type { ArcNode, ArcTree } from "./types.ts";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(
    /"/g,
    "&quot;",
  );

const STYLE = `
:root { color-scheme: light dark; }
body { margin: 0 auto; max-width: 46rem; padding: 2rem 1.25rem 4rem; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
h1 { font-size: 1.5rem; margin-bottom: .25rem; }
h2 { font-size: 1.1rem; margin: 1.75rem 0 .5rem; display: flex; align-items: baseline; gap: .6rem; }
h2 small { font-weight: 400; opacity: .6; font-size: .85rem; }
p, li { color: inherit; }
.muted { opacity: .65; }
nav a, section > p a { display: inline-block; margin-right: 1rem; }
details { border: 1px solid rgba(127,127,127,.25); border-radius: 6px; padding: .35rem .9rem; }
summary { cursor: pointer; opacity: .75; }
ul { list-style: none; padding-left: 1.1rem; }
ul ul { padding-left: 1.1rem; }
li.folder > span { font-weight: 600; }
a { color: #2f6fed; }
`.trim();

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

function page(location: ArcLocation, tree: ArcTree): string {
  const stems = uniqueStems(tree.spaces.map((s) => spaceLabel(s)));
  const sections = tree.spaces
    .map((space, i) => {
      const file = `${stems[i]}.html`;
      return `<section>
  <h2>${esc(spaceLabel(space))}<small>${
        countTabs(space.children)
      } links</small></h2>
  <p><a href="/dl/space/${encodeURIComponent(space.id)}.html" download="${
        esc(file)
      }">Download bookmarks for this space</a></p>
  <details><summary>Browse</summary>${list(space.children)}</details>
</section>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ArcHarbor — Arc export</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Your Arc data</h1>
<p class="muted">Read from ${
    esc(location.root)
  }. Nothing leaves this computer.</p>
<p class="muted">${tree.stats.spaces} spaces · ${tree.stats.tabs} links · ${tree.stats.folders} folders</p>
<nav>
  <a href="/dl/all-spaces.html" download="all-spaces.html">All spaces (bookmarks)</a>
  <a href="/dl/tabs.csv" download="tabs.csv">CSV</a>
  <a href="/dl/tabs.md" download="tabs.md">Markdown</a>
  <a href="/dl/spaces.json" download="spaces.json">JSON</a>
</nav>
${sections}
</body>
</html>
`;
}

const download = (name: string, type: string, body: string) =>
  new Response(body, {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${name}"`,
    },
  });

/**
 * Local-only viewer with per-space downloads. Bound to loopback on purpose:
 * the sidebar lists everything the person ever had open.
 */
export function serveUi(
  location: ArcLocation,
  tree: ArcTree,
  exportedAt: Date,
  port: number,
): number {
  const server = Deno.serve({ hostname: "127.0.0.1", port }, (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === "/") {
      return new Response(page(location, tree), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (path === "/dl/all-spaces.html") {
      const roots = tree.spaces.map((s) => ({
        title: spaceLabel(s),
        children: s.children,
      }));
      return download(
        "all-spaces.html",
        "text/html; charset=utf-8",
        bookmarksHtml("Arc bookmarks", roots),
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
    if (space) {
      const match = tree.spaces.find((s) => s.id === space[1]);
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
    }
    return new Response("Not found", { status: 404 });
  });
  return (server.addr as Deno.NetAddr).port;
}
