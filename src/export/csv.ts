import type { ArcTree } from "../types.ts";
import { flattenTree, SOURCE_LABEL, type TabRow } from "./common.ts";

/** RFC 4180: quote when needed, double embedded quotes. */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") +
    "\r\n";
}

export function rowsToCsv(headers: string[], rows: TabRow[]): string {
  return toCsv(
    headers,
    rows.map((r) => [
      r.space,
      r.folder,
      r.title,
      r.url,
      SOURCE_LABEL[r.source],
      r.last_active_utc,
    ]),
  );
}

export const TAB_HEADERS = [
  "space",
  "folder",
  "title",
  "url",
  "source",
  "last_active_utc",
];

export function tabsCsv(tree: ArcTree): string {
  return rowsToCsv(TAB_HEADERS, flattenTree(tree));
}
