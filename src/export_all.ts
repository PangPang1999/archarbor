import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ArcLocation } from "./detect.ts";
import { readHistory } from "./history.ts";
import {
  deriveStorageKey,
  loginsCsv,
  readLogins,
  readSafeStoragePassword,
} from "./passwords.ts";
import { bookmarksHtml } from "./export/bookmarks.ts";
import { combinedRoots, spaceLabel } from "./export/common.ts";
import { tabsCsv, toCsv } from "./export/csv.ts";
import { tabsMarkdown } from "./export/markdown.ts";
import { uniqueStems } from "./export/slugs.ts";
import { renderSummary } from "./summary.ts";
import type { ArcTree } from "./types.ts";

export interface ExportOptions {
  outDir: string;
  /** Decrypt saved passwords to CSV (macOS Keychain). Off by default. */
  passwords: boolean;
  topSitesLimit: number;
}

export interface ExportResult {
  outDir: string;
  /** Paths relative to `outDir`, in the order they were written. */
  files: string[];
  warnings: string[];
  profilesWithHistory: string[];
  historyRows: number;
  passwordsExported?: number;
}

function write(
  outDir: string,
  rel: string,
  content: string,
  mode?: number,
): string {
  const path = join(outDir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, mode === undefined ? undefined : { mode });
  return rel;
}

export function exportTree(
  tree: ArcTree,
  outDir: string,
  exportedAt: Date,
): { files: string[]; warnings: string[] } {
  const files: string[] = [];
  const warnings: string[] = [];
  const skipped = { count: 0 };
  files.push(
    write(
      outDir,
      "bookmarks/all-spaces.html",
      bookmarksHtml("Arc bookmarks", combinedRoots(tree), skipped),
    ),
  );
  // Chrome and Safari import only the first top-level folder of a file, so each Space gets its own.
  const stems = uniqueStems(tree.spaces.map((s) => spaceLabel(s)));
  tree.spaces.forEach((space, i) => {
    files.push(
      write(
        outDir,
        `bookmarks/per-space/${stems[i]}.html`,
        bookmarksHtml(
          spaceLabel(space),
          [{ title: spaceLabel(space), children: space.children }],
          skipped,
        ),
      ),
    );
  });
  if (skipped.count) {
    warnings.push(
      `${skipped.count} arc:// link(s) were left out of the bookmarks files (they only open inside Arc); they are still in tabs.csv.`,
    );
  }
  files.push(write(outDir, "data/tabs.csv", tabsCsv(tree)));
  files.push(write(outDir, "data/tabs.md", tabsMarkdown(tree, exportedAt)));
  files.push(
    write(
      outDir,
      "data/spaces.json",
      JSON.stringify(
        {
          ...stripStats(tree),
          exported_at: exportedAt.toISOString(),
          stats: tree.stats,
        },
        null,
        2,
      ) + "\n",
    ),
  );
  return { files, warnings };
}

function stripStats(tree: ArcTree): Omit<ArcTree, "stats"> {
  const { stats: _stats, ...rest } = tree;
  return rest;
}

export async function exportAll(
  location: ArcLocation,
  tree: ArcTree,
  opts: ExportOptions,
): Promise<ExportResult> {
  const exportedAt = new Date();
  const { files, warnings } = exportTree(tree, opts.outDir, exportedAt);
  warnings.push(...tree.warnings);

  const result: ExportResult = {
    outDir: opts.outDir,
    files,
    warnings,
    profilesWithHistory: [],
    historyRows: 0,
  };

  for (const profile of location.profiles) {
    if (profile.history) {
      const rows = readHistory(profile.history);
      result.historyRows += rows.length;
      result.profilesWithHistory.push(profile.name);
      const historyRows = rows.map((
        r,
      ) => [
        r.url,
        r.title,
        String(r.visitCount),
        String(r.typedCount),
        r.lastVisit ?? "",
      ]);
      files.push(
        write(
          opts.outDir,
          `history/${profile.name}/history.csv`,
          toCsv(
            ["url", "title", "visit_count", "typed_count", "last_visit"],
            historyRows,
          ),
        ),
      );
      files.push(
        write(
          opts.outDir,
          `history/${profile.name}/top-sites.csv`,
          toCsv(
            ["url", "title", "visit_count", "typed_count", "last_visit"],
            historyRows.slice(0, opts.topSitesLimit),
          ),
        ),
      );
    }
  }

  if (opts.passwords) {
    const key = await deriveStorageKey(await readSafeStoragePassword());
    let exported = 0;
    let undecryptable = 0;
    for (const profile of location.profiles) {
      if (!profile.loginData) continue;
      const rows = await readLogins(profile.loginData, key);
      undecryptable += rows.filter((r) => r.password === null).length;
      exported += rows.length;
      // Saved passwords deserve stricter permissions than the rest of the export.
      files.push(
        write(
          opts.outDir,
          `passwords/${profile.name}/passwords.csv`,
          loginsCsv(rows),
          0o600,
        ),
      );
    }
    result.passwordsExported = exported;
    if (exported === 0) {
      warnings.push(
        "Password export found no saved passwords in Arc's profiles.",
      );
    } else {
      warnings.push(
        `passwords/ holds ${exported} saved password(s) in plain text — import them into your new browser, then delete that folder.`,
      );
    }
    if (undecryptable > 0) {
      warnings.push(
        `${undecryptable} password(s) could not be decrypted with the Keychain secret; they are left blank.`,
      );
    }
  }

  files.push(
    write(
      opts.outDir,
      "SUMMARY.txt",
      renderSummary(location, tree, result, exportedAt),
    ),
  );
  return result;
}
