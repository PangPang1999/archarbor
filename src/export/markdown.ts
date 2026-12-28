import type { ArcNode, ArcTree } from "../types.ts";
import { spaceLabel, UNASSIGNED } from "./common.ts";

const linkText = (title: string) => title.replace(/([[\]])/g, "\\$1");

function renderNodes(nodes: ArcNode[], depth: number, out: string[]) {
  const indent = "  ".repeat(depth);
  for (const n of nodes) {
    if (n.kind === "tab") {
      out.push(`${indent}- [${linkText(n.title)}](${n.url})`);
      continue;
    }
    out.push(`${indent}- **${n.title}**`);
    renderNodes(n.children, depth + 1, out);
  }
}

/** A readable outline that keeps page titles — the gap users called out in Arc's own export. */
export function tabsMarkdown(tree: ArcTree, exportedAt: Date): string {
  const out = [
    "# Arc export",
    "",
    `${tree.stats.spaces} space(s), ${tree.stats.tabs} link(s). Exported by ArcHarbor on ${
      exportedAt.toISOString().slice(0, 10)
    }.`,
    "",
  ];
  for (const space of tree.spaces) {
    out.push(`## ${spaceLabel(space)}`, "");
    if (space.children.length) renderNodes(space.children, 0, out);
    else out.push("_No links._");
    out.push("");
  }
  if (tree.unassignedFavorites.length) {
    out.push(`## Favorites — ${UNASSIGNED}`, "");
    renderNodes(tree.unassignedFavorites, 0, out);
    out.push("");
  }
  if (tree.orphanArchive.size) {
    out.push(`## Archived — ${UNASSIGNED}`, "");
    for (const month of [...tree.orphanArchive.keys()].sort().reverse()) {
      out.push(`- **${month}**`);
      for (const t of tree.orphanArchive.get(month)!) {
        out.push(`  - [${linkText(t.title)}](${t.url})`);
      }
    }
    out.push("");
  }
  return out.join("\n");
}
