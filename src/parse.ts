import type {
  ArcFolder,
  ArcNode,
  ArcSpace,
  ArcStats,
  ArcTab,
  ArcTree,
  TabSource,
} from "./types.ts";

type Obj = Record<string, unknown>;

/** Seconds between the Unix epoch and Apple's epoch (2001-01-01T00:00:00Z). */
const APPLE_EPOCH_OFFSET = 978307200;

export interface ParseOptions {
  /** Also include tabs the user closed by hand. Arc archives on its own by default. */
  includeManualArchive?: boolean;
}

export class UnrecognizedSidebarError extends Error {
  constructor(detail: string) {
    super(`Unrecognized StorableSidebar.json: ${detail}`);
    this.name = "UnrecognizedSidebarError";
  }
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function firstString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function toNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Arc stores timestamps as seconds since 2001-01-01 UTC. Tolerates milliseconds. */
export function appleToUnixMs(seconds: number): number {
  const s = seconds > 1e11 ? seconds / 1000 : seconds;
  return Math.round((s + APPLE_EPOCH_OFFSET) * 1000);
}

export function monthKey(unixMs: number): string {
  const d = new Date(unixMs);
  return `${d.getUTCFullYear()}-${
    String(d.getUTCMonth() + 1).padStart(2, "0")
  }`;
}

function isId(v: unknown): v is string | number {
  return typeof v === "string" || typeof v === "number";
}

interface ItemIndex {
  byId: Map<string, Obj>;
  order: Array<{ id: string; obj: Obj }>;
}

/**
 * Arc has shipped two shapes for `items`:
 *   - alternating pairs  [id, obj, id, obj, ...]  (current builds)
 *   - plain object lists [{ id, ... }, ...]       (older builds)
 * and a key/value object is accepted too.
 */
function indexItems(
  raw: unknown,
  warnings: string[],
  label: string,
): ItemIndex {
  const byId = new Map<string, Obj>();
  const order: Array<{ id: string; obj: Obj }> = [];
  const add = (id: string, obj: Obj) => {
    if (byId.has(id)) return;
    byId.set(id, obj);
    order.push({ id, obj });
  };
  if (Array.isArray(raw)) {
    if (raw.length > 0 && isId(raw[0])) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const obj = raw[i + 1];
        if (isObj(obj)) add(String(raw[i]), obj);
        else warnings.push(`${label}: skipped malformed pair at index ${i}`);
      }
    } else {
      raw.forEach((obj, i) => {
        if (isObj(obj)) add(String(obj.id ?? obj.uuid ?? `__index_${i}`), obj);
      });
    }
  } else if (isObj(raw)) {
    for (const [id, obj] of Object.entries(raw)) if (isObj(obj)) add(id, obj);
  } else if (raw !== undefined && raw !== null) {
    warnings.push(`${label}: expected an array or object`);
  }
  return { byId, order };
}

function indexSpaces(raw: unknown): Array<{ id: string; obj: Obj }> {
  const out: Array<{ id: string; obj: Obj }> = [];
  if (Array.isArray(raw)) {
    if (raw.length > 0 && isId(raw[0])) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const obj = raw[i + 1];
        if (isObj(obj)) out.push({ id: String(raw[i]), obj });
      }
    } else {
      raw.forEach((obj, i) => {
        if (isObj(obj)) {
          out.push({ id: String(obj.uuid ?? obj.id ?? `space-${i + 1}`), obj });
        }
      });
    }
  } else if (isObj(raw)) {
    for (const [id, obj] of Object.entries(raw)) {
      if (isObj(obj)) out.push({ id, obj });
    }
  }
  return out;
}

function findMainContainer(containers: unknown): Obj | null {
  const list: Obj[] = Array.isArray(containers)
    ? containers.filter(isObj)
    : isObj(containers)
    ? Object.values(containers).filter(isObj)
    : [];
  const withSpacesAndItems = list.find((c) => "items" in c && "spaces" in c);
  if (withSpacesAndItems) return withSpacesAndItems;
  // Older builds: the container right after the one holding `global`.
  const globalIdx = list.findIndex((c) => "global" in c);
  if (globalIdx >= 0 && list[globalIdx + 1]) return list[globalIdx + 1];
  return [...list].sort((a, b) =>
    Object.keys(b).length - Object.keys(a).length
  )[0] ?? null;
}

function tabOf(obj: Obj): Omit<ArcTab, "kind" | "source"> | null {
  const data = isObj(obj.data) ? obj.data : {};
  const tab = isObj(data.tab) ? data.tab : {};
  const url = firstString(tab.savedURL, obj.savedURL, tab.url, obj.url);
  if (!url) return null;
  const lastActiveAt = toNumber(tab.timeLastActiveAt) ??
    toNumber(obj.timeLastActiveAt);
  return {
    title: firstString(obj.title, tab.savedTitle, obj.savedTitle) || url,
    url,
    lastActiveAt: lastActiveAt === undefined
      ? undefined
      : appleToUnixMs(lastActiveAt),
  };
}

/**
 * Children of a container. Current builds point down through `childrenIds`;
 * older builds only had children pointing up through `parentID`.
 */
function childrenOf(
  id: string,
  items: ItemIndex,
  warnings: string[],
  source: TabSource,
  seen: Set<string> = new Set(),
): ArcNode[] {
  if (seen.has(id)) {
    warnings.push(`cycle detected at item ${id}`);
    return [];
  }
  seen.add(id);
  const node = items.byId.get(id);
  let childIds: string[];
  if (node && Array.isArray(node.childrenIds)) {
    childIds = node.childrenIds.filter((v): v is string =>
      typeof v === "string"
    );
  } else {
    childIds = items.order
      .filter((e) =>
        e.obj.parentID !== undefined && String(e.obj.parentID) === id
      )
      .map((e) => e.id);
  }
  if (childIds.length === 0 && node) {
    // A container that is itself a tab.
    const self = tabOf(node);
    return self ? [{ kind: "tab", ...self, source }] : [];
  }
  const out: ArcNode[] = [];
  for (const cid of childIds) {
    const child = items.byId.get(cid);
    if (!child) continue;
    const tab = tabOf(child);
    if (tab) {
      out.push({ kind: "tab", ...tab, source });
      continue;
    }
    const children = childrenOf(cid, items, warnings, source, new Set(seen));
    if (children.length) {
      const folder: ArcFolder = {
        kind: "folder",
        title: firstString(child.title) || "Untitled folder",
        source,
        children,
      };
      out.push(folder);
    }
  }
  seen.delete(id);
  return out;
}

/**
 * Last resort when the layout is not the one we know: every link in the file,
 * in file order, without folders. Better than sending someone away empty-handed.
 */
function salvageTabs(items: ItemIndex): ArcNode[] {
  const seen = new Set<string>();
  const out: ArcNode[] = [];
  for (const { obj } of items.order) {
    const tab = tabOf(obj);
    if (!tab || seen.has(tab.url)) continue;
    seen.add(tab.url);
    out.push({ kind: "tab", ...tab, source: "pinned" });
  }
  return out;
}

/** `containerIDs` alternates a label ("pinned" / "unpinned", bare or wrapped) with an id. */
function spaceContainers(space: Obj): { pinned: string[]; unpinned: string[] } {
  const out = { pinned: [] as string[], unpinned: [] as string[] };
  const ids = space.containerIDs ?? space.newContainerIDs;
  if (!Array.isArray(ids)) return out;
  for (let i = 0; i < ids.length - 1; i++) {
    const a = ids[i];
    const b = ids[i + 1];
    let label: "pinned" | "unpinned" | null = null;
    if (a === "pinned" || a === "unpinned") label = a;
    else if (isObj(a)) {
      if ("pinned" in a) label = "pinned";
      else if ("unpinned" in a) label = "unpinned";
    }
    if (label && typeof b === "string") {
      out[label].push(b);
      i++;
    }
  }
  return out;
}

/**
 * Profile tags look like `{ default: true }` or
 * `{ custom: { _0: { machineID, directoryBasename } } }`.
 */
function profileKeyOf(tag: unknown): string {
  if (!isObj(tag)) return "__unknown__";
  if (tag.default === true) return "default";
  const custom = isObj(tag.custom) ? tag.custom._0 : undefined;
  if (isObj(custom)) {
    return `custom:${String(custom.machineID ?? "")}:${
      String(custom.directoryBasename ?? "")
    }`;
  }
  return "__unknown__";
}

function collectUrls(nodes: ArcNode[], into: Set<string>) {
  for (const n of nodes) {
    if (n.kind === "tab") into.add(n.url);
    else collectUrls(n.children, into);
  }
}

function excludeUrls(nodes: ArcNode[], exclude: Set<string>): ArcNode[] {
  const out: ArcNode[] = [];
  for (const n of nodes) {
    if (n.kind === "tab") {
      if (!exclude.has(n.url)) out.push(n);
      continue;
    }
    const children = excludeUrls(n.children, exclude);
    if (children.length) out.push({ ...n, children });
  }
  return out;
}

interface ArchivedEntry {
  tab: ArcTab;
  spaceId: string | null;
}

function archiveEntries(
  archiveJson: unknown,
  opts: ParseOptions,
  warnings: string[],
): ArchivedEntry[] {
  if (!isObj(archiveJson) || !("items" in archiveJson)) return [];
  const index = indexItems(archiveJson.items, warnings, "archive.items");
  const out: ArchivedEntry[] = [];
  for (const { obj } of index.order) {
    const reason = String(obj.reason ?? "");
    if (
      reason !== "auto" && !(opts.includeManualArchive && reason === "manual")
    ) continue;
    const archivedAt = toNumber(obj.archivedAt);
    const sideItem = isObj(obj.sidebarItem) ? obj.sidebarItem : null;
    if (!sideItem || archivedAt === undefined) continue;
    const tab = tabOf(sideItem);
    if (!tab) continue;
    const space = isObj(obj.source) ? obj.source.space : undefined;
    out.push({
      tab: {
        kind: "tab",
        ...tab,
        source: "archived",
        lastActiveAt: appleToUnixMs(archivedAt),
      },
      spaceId: isObj(space) && typeof space._0 === "string" ? space._0 : null,
    });
  }
  return out;
}

/** Keep one entry per URL: the most recently archived. */
function latestPerUrl(entries: ArchivedEntry[]): ArchivedEntry[] {
  const byUrl = new Map<string, ArchivedEntry>();
  for (const e of entries) {
    const prev = byUrl.get(e.tab.url);
    if (!prev || (e.tab.lastActiveAt ?? 0) >= (prev.tab.lastActiveAt ?? 0)) {
      byUrl.set(e.tab.url, e);
    }
  }
  return [...byUrl.values()];
}

/** Group archived tabs into month folders, newest month first. */
function monthFolders(tabs: ArcTab[]): ArcNode[] {
  const byMonth = new Map<string, ArcTab[]>();
  for (const tab of tabs) {
    const key = monthKey(tab.lastActiveAt ?? Date.now());
    const bucket = byMonth.get(key);
    if (bucket) bucket.push(tab);
    else byMonth.set(key, [tab]);
  }
  return [...byMonth.keys()]
    .sort()
    .reverse()
    .map((month): ArcFolder => ({
      kind: "folder",
      title: month,
      source: "archived",
      children: byMonth.get(month)!,
    }));
}

export function computeStats(tree: Omit<ArcTree, "stats">): ArcStats {
  const stats: ArcStats = {
    spaces: tree.spaces.length,
    tabs: 0,
    pinned: 0,
    open: 0,
    favorite: 0,
    archived: 0,
    folders: 0,
  };
  const walk = (nodes: ArcNode[]) => {
    for (const n of nodes) {
      if (n.kind === "folder") {
        stats.folders++;
        walk(n.children);
        continue;
      }
      stats.tabs++;
      stats[n.source ?? "pinned"]++;
    }
  };
  for (const s of tree.spaces) walk(s.children);
  walk(tree.unassignedFavorites);
  for (const tabs of tree.orphanArchive.values()) {
    stats.tabs += tabs.length;
    stats.archived += tabs.length;
  }
  return stats;
}

export function parseArc(
  sidebarJson: unknown,
  archiveJson: unknown | null,
  opts: ParseOptions = {},
): ArcTree {
  const warnings: string[] = [];
  const root = isObj(sidebarJson) ? sidebarJson : {};
  const sidebar = isObj(root.sidebar) ? root.sidebar : root;
  const main = findMainContainer(sidebar.containers);
  if (!main) {
    throw new UnrecognizedSidebarError(
      "no sidebar container holding spaces and items",
    );
  }

  const items = indexItems(main.items, warnings, "sidebar.items");
  const spaces: ArcSpace[] = [];
  const spaceIndexById = new Map<string, number>();

  for (const { id, obj } of indexSpaces(main.spaces)) {
    const { pinned, unpinned } = spaceContainers(obj);
    const children: ArcNode[] = [];
    for (const cid of pinned) {
      children.push(...childrenOf(cid, items, warnings, "pinned"));
    }
    const openNodes: ArcNode[] = [];
    for (const cid of unpinned) {
      openNodes.push(...childrenOf(cid, items, warnings, "open"));
    }
    // A URL that is pinned does not need to show up again as an open tab.
    const pinnedUrls = new Set<string>();
    collectUrls(children, pinnedUrls);
    const openFiltered = excludeUrls(openNodes, pinnedUrls);
    if (openFiltered.length) {
      children.push({
        kind: "folder",
        title: "Open tabs",
        source: "open",
        children: openFiltered,
      });
    }
    const customInfo = isObj(obj.customInfo) ? obj.customInfo : {};
    const icon = isObj(customInfo.iconType) ? customInfo.iconType : undefined;
    spaceIndexById.set(id, spaces.length);
    spaces.push({
      id,
      title: firstString(obj.title) || `Space ${spaces.length + 1}`,
      emoji: icon
        ? firstString(icon.emoji_v2, icon.emoji) || undefined
        : undefined,
      profile: profileKeyOf(obj.profile),
      children,
    });
  }

  // No Space yielded anything: the layout differs from every shape we know of. Salvage.
  let salvageMode = false;
  if (!spaces.some((s) => s.children.length > 0)) {
    const salvaged = salvageTabs(items);
    if (salvaged.length > 0) {
      salvageMode = true;
      warnings.push(
        "This layout is not one ArcHarbor recognises. Every link in the file was recovered in file order, without folders. Please run `archarbor doctor` and report it.",
      );
      spaces.push({
        id: "recovered",
        title: "Recovered links",
        profile: "salvage",
        children: salvaged,
      });
    }
  }

  // Favorites (Arc calls them "top apps"): one list per profile, matched back to spaces.
  const topIds: unknown[] = salvageMode
    ? []
    : Array.isArray(main.topAppsContainerIDs)
    ? main.topAppsContainerIDs
    : Array.isArray(main.topAppContainerIDs)
    ? main.topAppContainerIDs
    : [];
  const unassignedFavorites: ArcNode[] = [];
  for (let i = 0; i < topIds.length - 1; i++) {
    const tag = topIds[i];
    const containerId = topIds[i + 1];
    if (!isObj(tag) || typeof containerId !== "string") continue;
    const children = childrenOf(containerId, items, warnings, "favorite");
    if (children.length === 0) {
      i++;
      continue;
    }
    const profile = profileKeyOf(tag);
    const owners = spaces.filter((s) => s.profile === profile);
    if (owners.length === 0) unassignedFavorites.push(...children);
    for (const s of owners) {
      s.children.unshift({
        kind: "folder",
        title: "Favorites",
        source: "favorite",
        children,
      });
    }
    i++;
  }

  // Auto-archived tabs, grouped per space by month.
  const bySpace = new Map<string, ArchivedEntry[]>();
  const orphanEntries: ArchivedEntry[] = [];
  for (
    const entry of latestPerUrl(archiveEntries(archiveJson, opts, warnings))
  ) {
    const spaceId = entry.spaceId !== null && spaceIndexById.has(entry.spaceId)
      ? entry.spaceId
      : null;
    if (spaceId === null) {
      orphanEntries.push(entry);
      continue;
    }
    let bucket = bySpace.get(spaceId);
    if (!bucket) bySpace.set(spaceId, bucket = []);
    bucket.push(entry);
  }
  for (const [spaceId, entries] of bySpace) {
    spaces[spaceIndexById.get(spaceId)!].children.push({
      kind: "folder",
      title: "Archived",
      source: "archived",
      children: monthFolders(entries.map((e) => e.tab)),
    });
  }
  const orphanArchive = new Map<string, ArcTab[]>();
  for (const folder of monthFolders(orphanEntries.map((e) => e.tab))) {
    if (folder.kind === "folder") {
      orphanArchive.set(folder.title, folder.children as ArcTab[]);
    }
  }

  const tree: Omit<ArcTree, "stats"> = {
    spaces,
    unassignedFavorites,
    orphanArchive,
    warnings,
  };
  return { ...tree, stats: computeStats(tree) };
}

/** Structural facts about the sidebar files: field names and counts only, never contents. */
export interface SidebarShape {
  containers: { kind: "array" | "object" | "missing"; count: number };
  mainContainer: { index: number; keys: string[] } | null;
  items: ListShape;
  spaces: ListShape;
  pinnedLists: number;
  unpinnedLists: number;
  favoriteLists: number;
  archive: { entries: number; reasons: Record<string, number> } | null;
}

interface ListShape {
  kind: "pairs" | "objects" | "object" | "missing";
  count: number;
  keys: string[];
}

function describeList(raw: unknown): ListShape & { objs: Obj[] } {
  if (Array.isArray(raw)) {
    if (raw.length > 0 && isId(raw[0])) {
      const objs: Obj[] = [];
      for (let i = 1; i < raw.length; i += 2) {
        if (isObj(raw[i])) objs.push(raw[i]);
      }
      return { kind: "pairs", count: objs.length, objs, keys: keyUnion(objs) };
    }
    const objs = raw.filter(isObj);
    return { kind: "objects", count: objs.length, objs, keys: keyUnion(objs) };
  }
  if (isObj(raw)) {
    const objs = Object.values(raw).filter(isObj);
    return { kind: "object", count: objs.length, objs, keys: keyUnion(objs) };
  }
  return { kind: "missing", count: 0, objs: [], keys: [] };
}

function keyUnion(objs: Obj[]): string[] {
  const keys = new Set<string>();
  for (const obj of objs.slice(0, 200)) {
    for (const key of Object.keys(obj)) keys.add(key);
  }
  return [...keys].sort();
}

function archiveSummary(archiveJson: unknown | null): SidebarShape["archive"] {
  if (!isObj(archiveJson) || !("items" in archiveJson)) return null;
  const entries = describeList(archiveJson.items).objs;
  // Unknown reasons are folded into "other" so nothing from the file is echoed verbatim.
  const reasons: Record<string, number> = {};
  for (const entry of entries) {
    const reason = entry.reason === "auto" || entry.reason === "manual"
      ? entry.reason
      : "other";
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  return { entries: entries.length, reasons };
}

/** Safe to paste into a bug report: names of fields and how many of each, nothing else. */
export function describeShape(
  sidebarJson: unknown,
  archiveJson: unknown | null,
): SidebarShape {
  const root = isObj(sidebarJson) ? sidebarJson : {};
  const sidebar = isObj(root.sidebar) ? root.sidebar : root;
  const list: Obj[] = Array.isArray(sidebar.containers)
    ? sidebar.containers.filter(isObj)
    : isObj(sidebar.containers)
    ? Object.values(sidebar.containers).filter(isObj)
    : [];
  const containers: SidebarShape["containers"] =
    Array.isArray(sidebar.containers)
      ? { kind: "array", count: list.length }
      : isObj(sidebar.containers)
      ? { kind: "object", count: list.length }
      : { kind: "missing", count: 0 };
  const archive = archiveSummary(archiveJson);
  const main = findMainContainer(sidebar.containers);
  if (!main) {
    return {
      containers,
      mainContainer: null,
      items: { kind: "missing", count: 0, keys: [] },
      spaces: { kind: "missing", count: 0, keys: [] },
      pinnedLists: 0,
      unpinnedLists: 0,
      favoriteLists: 0,
      archive,
    };
  }
  const items = describeList(main.items);
  const spaces = describeList(main.spaces);
  let pinnedLists = 0;
  let unpinnedLists = 0;
  for (const space of spaces.objs) {
    const lists = spaceContainers(space);
    pinnedLists += lists.pinned.length;
    unpinnedLists += lists.unpinned.length;
  }
  const top = Array.isArray(main.topAppsContainerIDs)
    ? main.topAppsContainerIDs
    : Array.isArray(main.topAppContainerIDs)
    ? main.topAppContainerIDs
    : [];
  let favoriteLists = 0;
  for (let i = 1; i < top.length; i += 2) {
    if (typeof top[i] === "string") favoriteLists++;
  }
  return {
    containers,
    mainContainer: {
      index: list.indexOf(main),
      keys: Object.keys(main).sort(),
    },
    items: { kind: items.kind, count: items.count, keys: items.keys },
    spaces: { kind: spaces.kind, count: spaces.count, keys: spaces.keys },
    pinnedLists,
    unpinnedLists,
    favoriteLists,
    archive,
  };
}
