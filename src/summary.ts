import type { ArcLocation } from "./detect.ts";
import { countTabs, spaceLabel } from "./export/common.ts";
import type { ExportResult } from "./export_all.ts";
import type { ArcTree } from "./types.ts";

function pad(label: string, width = 13): string {
  return (label + " ").padEnd(width);
}

const links = (n: number) => `${n} link${n === 1 ? "" : "s"}`;

export function renderSummary(
  location: ArcLocation,
  tree: ArcTree,
  result: ExportResult,
  exportedAt: Date,
): string {
  const s = tree.stats;
  const lines = [
    "ArcHarbor - Arc data export",
    `Exported: ${exportedAt.toISOString()}`,
    `Source:   ${location.root}`,
    "",
    "Found",
    `  ${pad("Spaces:")} ${s.spaces}`,
    `  ${
      pad("Links:")
    } ${s.tabs}  (pinned ${s.pinned}, open ${s.open}, favorites ${s.favorite}, archived ${s.archived})`,
    `  ${pad("Folders:")} ${s.folders}`,
    `  ${pad("Profiles:")} ${
      location.profiles.map((p) => p.name).join(", ") || "none"
    }`,
    "",
    "Links per space",
    ...tree.spaces.map((space) =>
      `  ${spaceLabel(space)}: ${links(countTabs(space.children))}`
    ),
    "",
    "Files",
    "  bookmarks/all-spaces.html         every space in one file (Firefox, Zen, Vivaldi, Edge)",
    "  bookmarks/per-space/*.html        one file per space (Chrome and Safari take one folder per file)",
    "  data/tabs.csv                     every link, flat",
    "  data/tabs.md                      every link, readable, with page titles",
    "  data/spaces.json                  the full tree",
    ...result.profilesWithHistory.map((p) =>
      `  history/${p}/history.csv        browsing history`
    ),
    ...(result.profilesWithHistory.length
      ? ["  history/<profile>/top-sites.csv   most visited"]
      : []),
    ...(result.passwordsExported === undefined ? [] : [
      "  passwords/<profile>/passwords.csv  saved passwords, plain text - delete after importing",
    ]),
    "",
  ];
  const warnings = [...tree.warnings, ...result.warnings];
  if (warnings.length) {
    lines.push("Warnings", ...warnings.map((w) => `  - ${w}`), "");
  }
  lines.push("ArcHarbor reads Arc's local files only; nothing was uploaded.");
  return lines.join("\n") + "\n";
}

export function renderStats(location: ArcLocation, tree: ArcTree): string {
  const s = tree.stats;
  const profiles = location.profiles.map((p) => {
    const has: string[] = [];
    if (p.history) has.push("history");
    if (p.loginData) has.push("saved passwords");
    return `${p.name}${has.length ? ` (${has.join(", ")})` : ""}`;
  });
  return [
    `Found Arc data in ${location.root}`,
    `  Spaces:      ${s.spaces}`,
    `  Links:       ${s.tabs}  (pinned ${s.pinned}, open ${s.open}, favorites ${s.favorite}, archived ${s.archived})`,
    `  Folders:     ${s.folders}`,
    `  Profiles:    ${profiles.join(" · ") || "none"}`,
    "",
    ...tree.spaces.map((space) =>
      `  ${spaceLabel(space)}: ${links(countTabs(space.children))}`
    ),
    ...tree.warnings.map((w) => `  warning: ${w}`),
  ].join("\n");
}
