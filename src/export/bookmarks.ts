import type { ArcNode } from "../types.ts";

const escText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => escText(s).replace(/"/g, "&quot;");

/** Arc-internal pages cannot be opened anywhere else, so they are left out of bookmarks. */
const isBookmarkable = (url: string) => !url.startsWith("arc://");

export interface BookmarkRoot {
  title: string;
  children: ArcNode[];
}

function renderNodes(
  nodes: ArcNode[],
  depth: number,
  out: string[],
  skipped: { count: number },
) {
  const indent = "    ".repeat(depth);
  for (const n of nodes) {
    if (n.kind === "tab") {
      if (!isBookmarkable(n.url)) {
        skipped.count++;
        continue;
      }
      const added = n.lastActiveAt
        ? ` ADD_DATE="${Math.floor(n.lastActiveAt / 1000)}"`
        : "";
      out.push(
        `${indent}<DT><A HREF="${escAttr(n.url)}"${added}>${
          escText(n.title)
        }</A>`,
      );
      continue;
    }
    out.push(`${indent}<DT><H3>${escText(n.title)}</H3>`);
    out.push(`${indent}<DL><p>`);
    renderNodes(n.children, depth + 1, out, skipped);
    out.push(`${indent}</DL><p>`);
  }
}

/**
 * Netscape bookmarks HTML, the format every mainstream browser imports.
 * `skipped` receives the number of tabs that were not exportable as bookmarks.
 */
export function bookmarksHtml(
  documentTitle: string,
  roots: BookmarkRoot[],
  skipped: { count: number } = { count: 0 },
): string {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- Exported by ArcHarbor from Arc browser data. -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    `<TITLE>${escText(documentTitle)}</TITLE>`,
    `<H1>${escText(documentTitle)}</H1>`,
    "<DL><p>",
  ];
  for (const root of roots) {
    lines.push(`    <DT><H3>${escText(root.title)}</H3>`);
    lines.push("    <DL><p>");
    renderNodes(root.children, 2, lines, skipped);
    lines.push("    </DL><p>");
  }
  lines.push("</DL><p>");
  return lines.join("\n") + "\n";
}
