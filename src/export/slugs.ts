/** Filesystem-safe name from a Space title; keeps letters in any script. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "untitled";
}

/** Numbered, collision-free file stems: `01-work`, `02-work-2`, … */
export function uniqueStems(titles: string[]): string[] {
  const used = new Map<string, number>();
  return titles.map((title, i) => {
    const base = `${String(i + 1).padStart(2, "0")}-${slugify(title)}`;
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  });
}
