# Harbor

**Get your Arc browser data back — Spaces, folders, pinned tabs, favorites and
auto-archived tabs — as bookmarks any browser can import. Runs locally. Uploads
nothing.**

Arc was sunset on December 22, 2026. The Browser Company's own export is a flat
list of links without titles, and the app no longer signs in. The data is still
on your disk, though: as
[the official FAQ](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions)
puts it, "Data stored on your device stays there."

Harbor reads those files directly, without launching Arc.

## Why another exporter?

Several free tools already turn Spaces into bookmarks HTML, and some do it well:
the web tools ([ArcEscape](https://arcescape.com),
[Browsevo](https://browsevo.com/arc-export),
[arcaeologist](https://github.com/plainspace/arcaeologist)) keep titles, nested
folders and one file per Space. Harbor does not claim to beat them at that.

Harbor is for everything around it:

|                                             | Free scripts      | Web tools | Dia / Zen import | Harbor  |
| ------------------------------------------- | ----------------- | --------- | ---------------- | ------- |
| Spaces, folders, titles, one file per Space | some              | ✓         | ✓                | ✓       |
| Browsing history, per profile               | one               | —         | Dia              | ✓       |
| Saved passwords → CSV for _any_ browser     | one, unmaintained | —         | Dia only         | ✓ macOS |
| Single binary, Windows + macOS, no Python   | —                 | n/a       | ✓                | ✓       |
| Works offline, Arc not running              | ✓                 | ✓         | Dia only         | ✓       |

The per-Space files matter because Chrome and Safari import only the **first**
top-level folder of a bookmarks file — import one Space at a time there.
Firefox, Zen and Vivaldi take the whole file.

## Install

Download the binary for your platform from `dist/` (or build it:
`deno task build`), then run it. No dependencies, no installer.

```sh
# macOS (Apple Silicon)
./harbor scan

# Windows
.\harbor-x86_64-pc-windows-msvc.exe scan
```

Or run from source with [Deno 2.9+](https://deno.com):

```sh
deno run -A src/main.ts scan
```

## Use

```sh
harbor scan                                  # what is left on this machine; writes nothing
harbor export                                # writes ./arc-export-<timestamp>/
harbor export --out ~/Desktop/arc --passwords
harbor serve                                 # http://127.0.0.1:7373 — browse and download per Space
```

Harbor finds Arc's folder by itself. If it lived somewhere else, point at the
folder that holds `StorableSidebar.json`:

```sh
harbor export --arc-dir "~/Library/Application Support/Arc"
```

On Windows that folder is
`%LOCALAPPDATA%\Packages\TheBrowserCompany.Arc_<id>\LocalCache\Local\Arc`.

## What you get

```
bookmarks/all-spaces.html         every Space as a top-level folder
bookmarks/per-space/01-work.html  one Space per file — for Chrome, Safari, Edge
data/tabs.csv                     every link, flat
data/tabs.md                      every link with its page title
data/spaces.json                  the full tree
history/<profile>/history.csv     browsing history, most visited first
history/<profile>/top-sites.csv   the 100 most visited sites
passwords/<profile>/passwords.csv only with --passwords
SUMMARY.txt
```

Import the HTML through your browser's bookmark manager (`chrome://bookmarks` →
⋮ → Import bookmarks; Safari → File → Import From → Bookmarks HTML File; Firefox
→ Manage Bookmarks → Import). Import **one per-Space file at a time** in Chrome
and Safari.

Inside each Space: **Favorites**, then pinned tabs and folders in Arc's order,
an **Open tabs** folder, and **Archived / YYYY-MM** for tabs Arc auto-archived.

## Passwords (macOS, experimental)

`--passwords` decrypts Arc's saved passwords into Chrome's CSV format, which
Chrome, Edge, Brave and Firefox all import. Arc stores them with a key kept in
the macOS Keychain under "Arc Safe Storage"; macOS will show one permission
prompt. Prefer not to grant it? Copy that password from Keychain Access and pass
it instead:

```sh
HARBOR_ARC_SAFE_STORAGE_PASSWORD="<password>" harbor export --passwords
```

The CSV is written with owner-only permissions. It is still plain text: import
it, then delete the folder. Windows uses app-bound encryption, which this build
does not attempt.

## Privacy

Harbor reads Arc's files and writes to the output folder. That is all. `serve`
binds to `127.0.0.1` only — the sidebar lists everything you ever had open, so
it never leaves the machine. Databases (`History`, `Login Data`) are opened from
a throwaway copy; Arc's originals are never written to.

## How it reads Arc

`StorableSidebar.json` has shipped in two shapes; Harbor handles both:

- **current** — `sidebar.containers[n].items` and `.spaces` are alternating
  `[id, object, …]` arrays; children hang off `childrenIds`.
- **legacy** — plain object lists; children point back through `parentID`.

Favorites come from `topAppsContainerIDs`, matched to Spaces by profile tag.
`StorableArchiveItems.json` supplies auto-archived tabs (timestamps are
Apple-epoch seconds). The structure was taken from three public parsers:
[ivnvxd/arc-export](https://github.com/ivnvxd/arc-export),
[plainspace/arcaeologist](https://github.com/plainspace/arcaeologist),
[rafcabezas/arc2zen](https://github.com/rafcabezas/arc2zen).

## Verification status

Be clear-eyed about what has and has not been checked:

- **Verified** — `deno task smoke` assembles a fake Arc profile from `fixtures/`
  (both shapes, nested folders, favorites, archive, a real encrypted
  `Login Data` SQLite file, a `History` file) and runs the CLI end to end
  against it: 49 checks covering every output file, the `serve` page, and the
  error paths. It passes against the source and against the compiled macOS
  binaries.
- **Not verified** — a real Arc profile. The fixtures are modelled on public
  parsers, not on a live machine. If your Arc build stored things differently,
  `harbor scan` will say so rather than guess; please open an issue with the Arc
  version you had.
- **Not verified** — the Keychain step against a real "Arc Safe Storage" entry,
  and the Windows build at runtime (it compiles; it has not been executed).
- **Not recovered** — Easels and Boosts are only referenced by ID on disk;
  cookies are not exported.

## Develop

```sh
deno task check && deno task lint && deno task fmt:check
deno task smoke                # end to end, from source
HARBOR_BIN=dist/harbor deno task smoke   # against a compiled binary
deno task build                # macOS binary for this machine; add --target for others
```

## License

MIT
