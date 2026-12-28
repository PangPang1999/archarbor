# ArcHarbor

**Get your Arc browser data back — Spaces, folders, pinned tabs, favorites and
auto-archived tabs — as bookmarks any browser can import. Runs locally. Uploads
nothing.**

Arc was sunset on December 22, 2026. The Browser Company's own export is a flat
list of links without titles, and the app no longer signs in. The data is still
on your disk, though: as
[the official FAQ](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions)
puts it, "Data stored on your device stays there."

ArcHarbor reads those files directly, without launching Arc.

## Why another exporter?

Several free tools already turn Spaces into bookmarks HTML, and some do it well:
the web tools ([ArcEscape](https://arcescape.com),
[Browsevo](https://browsevo.com/arc-export),
[arcaeologist](https://github.com/plainspace/arcaeologist)) keep titles, nested
folders and one file per Space. ArcHarbor does not claim to beat them at that.

ArcHarbor is for everything around it:

|                                             | Free scripts      | Web tools | Dia / Zen import | ArcHarbor |
| ------------------------------------------- | ----------------- | --------- | ---------------- | --------- |
| Spaces, folders, titles, one file per Space | some              | ✓         | ✓                | ✓         |
| Browsing history, per profile               | one               | —         | Dia              | ✓         |
| Saved passwords → CSV for _any_ browser     | one, unmaintained | —         | Dia only         | ✓ macOS   |
| Single binary, Windows + macOS, no Python   | —                 | n/a       | ✓                | ✓         |
| Works offline, Arc not running              | ✓                 | ✓         | Dia only         | ✓         |

The per-Space files matter because Chrome and Safari import only the **first**
top-level folder of a bookmarks file — import one Space at a time there.
Firefox, Zen and Vivaldi take the whole file.

## Install

Download the binary for your platform from
[Releases](https://github.com/PangPang1999/archarbor/releases), check it against
`SHA256SUMS.txt`, and run it. No dependencies, no installer.

| Platform                    | File                                    |
| --------------------------- | --------------------------------------- |
| macOS, Apple Silicon        | `archarbor`                             |
| macOS, Intel                | `archarbor-x86_64-apple-darwin`         |
| Windows, ARM                | `archarbor-aarch64-pc-windows-msvc.exe` |
| Windows, Intel / AMD 64-bit | `archarbor-x86_64-pc-windows-msvc.exe`  |

Or run from source with [Deno 2.9+](https://deno.com):
`deno run -A src/main.ts scan`.

### The binaries are not signed

Code signing costs $99 a year on macOS, so the first launch is blocked and you
let it through by hand, once:

- **macOS** — Gatekeeper refuses the file. Open _System Settings → Privacy &
  Security_ and click **Open Anyway**. For a command-line binary the direct
  route is `xattr -d com.apple.quarantine ./archarbor`.
- **Windows** — SmartScreen says it protected your PC. Click **More info → Run
  anyway**.

## Use

Run it with no command — that is what a double-click does. A page opens on your
computer (printed in the terminal, opened in your browser) that lists every
Space and has one **Export** button:

```sh
archarbor          # local page: browse each Space, export with one click
```

The command line does the same, and more:

```sh
archarbor scan     # what is left on this machine; writes nothing
archarbor export   # writes ./arc-export-<timestamp>/
archarbor doctor   # field names and counts only; paste it in a bug report
archarbor license  # does this computer have a license
archarbor unlock --key KEY   # after buying one: check it with the store, remember it
```

Options: `--out DIR`, `--passwords`, `--include-manual-archive`, `--arc-dir DIR`
(if Arc lived somewhere other than the default folder — on Windows that is
`%LOCALAPPDATA%\Packages\TheBrowserCompany.Arc_<id>\LocalCache\Local\Arc`).

## What you get

```
bookmarks/all-spaces.html          every Space as a top-level folder
bookmarks/per-space/01-work.html   one Space per file — for Chrome, Safari, Edge
data/tabs.csv                      every link, flat
data/tabs.md                       every link with its page title
data/spaces.json                   the full tree
history/<profile>/history.csv      browsing history, most visited first
history/<profile>/top-sites.csv    the 100 most visited sites
passwords/<profile>/passwords.csv  only with --passwords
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
ARCHARBOR_SAFE_STORAGE_PASSWORD="<password>" archarbor export --passwords
```

The CSV is written with owner-only permissions. It is still plain text: import
it, then delete the folder. Windows uses app-bound encryption, which this build
does not attempt.

## Privacy

ArcHarbor reads Arc's files and writes to the output folder. That is all. The
local page binds to `127.0.0.1` only, and answers only to the link the terminal
printed: each run has a random token in its URL, and requests without it — or
with any other Host — are refused. That matters because the page can export
saved passwords. The sidebar lists everything you ever had open, so it never
leaves the machine. Databases (`History`, `Login Data`) are opened from a
throwaway copy; Arc's originals are never written to. `doctor` prints field
names and counts, never a Space name, link or title.

The binaries' network permission covers the loopback interface only, for the
local page (`--allow-net=127.0.0.1,localhost` in `deno.json`): this build cannot
open a connection to the internet. When a licence store is connected, its one
address will be added to that list and named in the release notes, and the only
connection the program makes will be the licence check: the key and a public
organisation id, never a link, title or Space name.

## How it reads Arc

`StorableSidebar.json` has shipped in two shapes; ArcHarbor handles both:

- **current** — `sidebar.containers[n].items` and `.spaces` are alternating
  `[id, object, …]` arrays; children hang off `childrenIds`.
- **legacy** — plain object lists; children point back through `parentID`.

Favorites come from `topAppsContainerIDs`, matched to Spaces by profile tag.
`StorableArchiveItems.json` supplies auto-archived tabs (timestamps are
Apple-epoch seconds). If neither shape is recognised, every link in the file is
recovered in file order under a "Recovered links" Space rather than nothing. The
structure was taken from three public parsers:
[ivnvxd/arc-export](https://github.com/ivnvxd/arc-export),
[plainspace/arcaeologist](https://github.com/plainspace/arcaeologist),
[rafcabezas/arc2zen](https://github.com/rafcabezas/arc2zen).

## Verification status

Be clear-eyed about what has and has not been checked:

- **Verified** — `deno task smoke` assembles a fake Arc profile from `fixtures/`
  (all three shapes, nested folders, favorites, archive, a real encrypted
  `Login Data` SQLite file, a `History` file) and runs the CLI end to end
  against it: 65 checks covering every output file, the local page (including
  that it refuses requests without the token), `doctor` and the error paths. It
  passes against the source and against the compiled macOS binaries.
- **Verified** — what the binaries may reach. `deno task package` ends by
  reading the permission list Deno embeds in each of the four binaries and
  refusing anything but loopback (`scripts/permissions.ts`). The claim above is
  checked there, on every build.
- **Not verified** — a real Arc profile. The fixtures are modelled on public
  parsers, not on a live machine. If your export looks wrong, run
  `archarbor doctor` and open an issue with its output: it lists field names and
  counts only, so it is safe to post.
- **Not verified** — the Keychain step against a real "Arc Safe Storage" entry,
  and the Windows builds at runtime (they compile; they have not been executed).
- **Not recovered** — Easels and Boosts are only referenced by ID on disk;
  cookies are not exported.

## Price

Free while in beta. Later: a one-time US$9 to unlock password export. Everything
else stays free, and the source stays open under MIT. The check is a key that
the binary sends to the store on `unlock`, and again after 30 days; a receipt is
trusted offline for up to 90 days.

On the website:
[terms of service](https://pangpang1999.github.io/archarbor/terms.html), the
[refund policy](https://pangpang1999.github.io/archarbor/refunds.html) (14 days,
no questions asked) and the
[privacy policy](https://pangpang1999.github.io/archarbor/privacy.html).

## Develop

```sh
deno task check && deno task lint && deno task fmt:check
deno task smoke                            # end to end, from source
ARCHARBOR_BIN=dist/archarbor deno task smoke   # against a compiled binary
deno task package                          # all four binaries + SHA256SUMS.txt, then their permissions
```

## License

MIT
