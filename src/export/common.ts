import type { ArcNode, ArcSpace, ArcTree, TabSource } from "../types.ts";

export const UNASSIGNED = "(unassigned space)";

export const SOURCE_LABEL: Record<TabSource, string> = {
  pinned: "Pinned",
  open: "Open tab",
  favorite: "Favorite",
  archived: "Archived",
};

export interface TabRow {
  space: string;
  folder: string;
  title: string;
  url: string;
  source: TabSource;
  last_active_utc: string;
}

export function spaceLabel(space: ArcSpace): string {
  return space.emoji ? `${space.emoji} ${space.title}` : space.title;
}

function iso(ms: number | undefined): string {
  return ms === undefined ? "" : new Date(ms).toISOString();
}

/** Every tab in the tree as flat rows, in display order. */
export function flattenTree(tree: ArcTree): TabRow[] {
  const rows: TabRow[] = [];
  const walk = (space: string, path: string[], nodes: ArcNode[]) => {
    for (const n of nodes) {
      if (n.kind === "folder") {
        walk(space, [...path, n.title], n.children);
        continue;
      }
      rows.push({
        space,
        folder: path.join(" / "),
        title: n.title,
        url: n.url,
        source: n.source ?? "pinned",
        last_active_utc: iso(n.lastActiveAt),
      });
    }
  };
  for (const s of tree.spaces) walk(spaceLabel(s), [], s.children);
  walk(UNASSIGNED, [], tree.unassignedFavorites);
  for (const month of [...tree.orphanArchive.keys()].sort().reverse()) {
    for (const t of tree.orphanArchive.get(month)!) {
      rows.push({
        space: UNASSIGNED,
        folder: `Archived / ${month}`,
        title: t.title,
        url: t.url,
        source: "archived",
        last_active_utc: iso(t.lastActiveAt),
      });
    }
  }
  return rows;
}

/** One top-level folder per space, plus catch-all folders for leftovers. */
export function combinedRoots(
  tree: ArcTree,
): Array<{ title: string; children: ArcNode[] }> {
  const roots: Array<{ title: string; children: ArcNode[] }> = tree.spaces.map((
    s,
  ) => ({
    title: spaceLabel(s),
    children: s.children,
  }));
  if (tree.unassignedFavorites.length) {
    roots.push({
      title: "Favorites (unassigned space)",
      children: tree.unassignedFavorites,
    });
  }
  if (tree.orphanArchive.size) {
    const months: ArcNode[] = [...tree.orphanArchive.keys()]
      .sort()
      .reverse()
      .map((month) => ({
        kind: "folder",
        title: month,
        source: "archived",
        children: tree.orphanArchive.get(month)! as ArcNode[],
      }));
    roots.push({ title: "Archived (unassigned space)", children: months });
  }
  return roots;
}

export function countTabs(nodes: ArcNode[]): number {
  let n = 0;
  for (const node of nodes) {
    n += node.kind === "tab" ? 1 : countTabs(node.children);
  }
  return n;
}
