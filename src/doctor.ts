import type { ArcLocation } from "./detect.ts";
import type { SidebarShape } from "./parse.ts";
import type { ArcTree } from "./types.ts";

export interface DoctorInput {
  version: string;
  location: ArcLocation | null;
  lookedIn: string;
  sidebarBytes?: number;
  archiveBytes?: number;
  shape: SidebarShape | null;
  tree: ArcTree | null;
  error: string | null;
}

const KIND_LABEL: Record<SidebarShape["items"]["kind"], string> = {
  pairs: "alternating pairs",
  objects: "object list",
  object: "key/value object",
  missing: "missing",
};

function size(bytes: number | undefined): string {
  if (bytes === undefined) return "absent";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The home folder name can be a real name; keep it out of public bug reports. */
function maskHome(path: string): string {
  const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE");
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/**
 * Text for a bug report. Lists field names, counts and fixed program strings only —
 * never a Space name, link, page title or address.
 */
export function renderDoctor(input: DoctorInput): string {
  const { location, shape, tree } = input;
  const lines = [
    `ArcHarbor ${input.version} doctor · ${Deno.build.os}/${Deno.build.arch}`,
  ];
  if (!location) {
    lines.push(
      `Arc data: not found. Looked in: ${
        input.lookedIn ? maskHome(input.lookedIn) : "(no default location)"
      }`,
    );
  } else {
    lines.push(`Arc data: found in ${maskHome(location.root)}`);
    lines.push(`  StorableSidebar.json        ${size(input.sidebarBytes)}`);
    lines.push(`  StorableArchiveItems.json    ${size(input.archiveBytes)}`);
    const profiles = location.profiles.map((p) =>
      `${p.name} (${
        [p.history && "history", p.loginData && "saved passwords"].filter(
          Boolean,
        ).join(", ") ||
        "no databases"
      })`
    );
    lines.push(
      `  Chromium profiles:           ${profiles.join(" · ") || "none"}`,
    );
  }
  if (shape) {
    const list = (label: string, s: SidebarShape["items"]) =>
      `  ${label.padEnd(13)} ${KIND_LABEL[s.kind]} (${s.count})${
        s.keys.length ? ` · fields: ${s.keys.join(", ")}` : ""
      }`;
    lines.push("", "Sidebar shape:");
    lines.push(
      `  ${
        "containers".padEnd(13)
      } ${shape.containers.kind} (${shape.containers.count})`,
    );
    lines.push(
      shape.mainContainer
        ? `  ${"main".padEnd(13)} #${shape.mainContainer.index} · fields: ${
          shape.mainContainer.keys.join(", ")
        }`
        : "  main          not found",
    );
    lines.push(list("items", shape.items));
    lines.push(list("spaces", shape.spaces));
    lines.push(
      `  lists: pinned ${shape.pinnedLists} · unpinned ${shape.unpinnedLists} · favorites ${shape.favoriteLists}`,
    );
    if (shape.archive) {
      const reasons = Object.entries(shape.archive.reasons)
        .map(([reason, count]) => `${reason} ${count}`)
        .join(" · ");
      lines.push(
        `  ${"archive".padEnd(13)} ${shape.archive.entries} entries${
          reasons ? ` · ${reasons}` : ""
        }`,
      );
    }
  }
  lines.push("");
  if (location) {
    if (tree) {
      const s = tree.stats;
      lines.push(
        `Parse: ok · ${s.spaces} spaces · ${s.tabs} links (pinned ${s.pinned}, open ${s.open}, favorites ${s.favorite}, archived ${s.archived}) · ${s.folders} folders`,
      );
    } else {
      lines.push(`Parse: FAILED${input.error ? ` - ${input.error}` : ""}`);
      lines.push("Please open an issue and paste this whole output.");
    }
    for (const warning of tree?.warnings ?? []) {
      lines.push(`  warning: ${warning}`);
    }
    lines.push(
      "",
      "This output lists field names and counts only. It contains none of your space names, links, page titles or email addresses.",
    );
  }
  return lines.join("\n");
}
