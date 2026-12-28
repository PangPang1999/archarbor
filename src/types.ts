/** Where a tab sat in Arc's sidebar; drives export grouping. */
export type TabSource = "pinned" | "open" | "favorite" | "archived";

export interface ArcTab {
  kind: "tab";
  title: string;
  url: string;
  source?: TabSource;
  /** Unix epoch milliseconds, when known. */
  lastActiveAt?: number;
}

export interface ArcFolder {
  kind: "folder";
  title: string;
  source?: TabSource;
  children: ArcNode[];
}

export type ArcNode = ArcTab | ArcFolder;

export interface ArcSpace {
  id: string;
  title: string;
  emoji?: string;
  /** Profile tag as recorded by Arc. Diagnostics only. */
  profile: string;
  children: ArcNode[];
}

export interface ArcStats {
  spaces: number;
  tabs: number;
  pinned: number;
  open: number;
  favorite: number;
  archived: number;
  folders: number;
}

export interface ArcTree {
  spaces: ArcSpace[];
  /** Favorites whose Arc profile no longer matches any space. */
  unassignedFavorites: ArcNode[];
  /** Auto-archived tabs whose space no longer exists, keyed by month (YYYY-MM). */
  orphanArchive: Map<string, ArcTab[]>;
  warnings: string[];
  stats: ArcStats;
}
