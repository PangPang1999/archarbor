// End-to-end check: assembles a fake Arc profile from the fixtures, runs the CLI
// against it the way a user would, and asserts on what it writes.
//   deno task smoke                 (runs from source)
//   ARCHARBOR_BIN=dist/archarbor deno task smoke   (runs a compiled binary)
import { DatabaseSync } from "node:sqlite";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import manifest from "../deno.json" with { type: "json" };

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SECRET = "archarbor-test-secret";
const PLAIN_PASSWORD = "s3cret-pw";
const CHROMIUM_OFFSET_US = 11644473600000000n;

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(
    `${ok ? "ok  " : "FAIL"}  ${name}${
      ok || !detail ? "" : `\n      ${detail}`
    }`,
  );
}

async function run(args: string[], env: Record<string, string> = {}) {
  const bin = Deno.env.get("ARCHARBOR_BIN");
  const command = new Deno.Command(bin ?? "deno", {
    args: bin ? args : ["run", "-A", join(ROOT, "src/main.ts"), ...args],
    env,
    stdout: "piped",
    stderr: "piped",
  });
  const { code, stdout, stderr } = await command.output();
  const dec = (b: Uint8Array) => new TextDecoder().decode(b);
  return { code, out: dec(stdout), err: dec(stderr) };
}

function chromiumTime(iso: string): bigint {
  return BigInt(Date.parse(iso)) * 1000n + CHROMIUM_OFFSET_US;
}

/** Mirrors Chromium's scheme so the decrypt path is exercised with a real ciphertext. */
async function encryptLikeChromium(plain: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(SECRET),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode("saltysalt"),
      iterations: 1003,
      hash: "SHA-1",
    },
    material,
    128,
  );
  const key = await crypto.subtle.importKey(
    "raw",
    bits,
    { name: "AES-CBC" },
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-CBC", iv: new Uint8Array(16).fill(0x20) },
      key,
      enc.encode(plain),
    ),
  );
  const blob = new Uint8Array(3 + ciphertext.length);
  blob.set(enc.encode("v10"), 0);
  blob.set(ciphertext, 3);
  return blob;
}

async function buildProfile(
  dir: string,
  sidebar: string,
  withDatabases: boolean,
) {
  mkdirSync(dir, { recursive: true });
  copyFileSync(
    join(ROOT, "fixtures", sidebar),
    join(dir, "StorableSidebar.json"),
  );
  if (sidebar === "sidebar-current.json") {
    copyFileSync(
      join(ROOT, "fixtures", "archive.json"),
      join(dir, "StorableArchiveItems.json"),
    );
  }
  if (!withDatabases) return;
  const profile = join(dir, "User Data", "Default");
  mkdirSync(profile, { recursive: true });

  const history = new DatabaseSync(join(profile, "History"));
  history.exec(
    "CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER DEFAULT 0 NOT NULL, typed_count INTEGER DEFAULT 0 NOT NULL, last_visit_time INTEGER NOT NULL, hidden INTEGER DEFAULT 0 NOT NULL)",
  );
  const visit = history.prepare(
    "INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time) VALUES (?, ?, ?, ?, ?)",
  );
  visit.run(
    "https://news.example.com",
    "News",
    3,
    1,
    chromiumTime("2026-12-01T10:00:00Z"),
  );
  visit.run(
    "https://docs.example.com",
    "Docs",
    10,
    2,
    chromiumTime("2026-12-02T11:30:00Z"),
  );
  visit.run(
    "https://wiki.example.com",
    "Wiki",
    1,
    0,
    chromiumTime("2026-11-15T08:00:00Z"),
  );
  history.close();

  const logins = new DatabaseSync(join(profile, "Login Data"));
  logins.exec(
    "CREATE TABLE logins (origin_url TEXT NOT NULL, action_url TEXT, username_element TEXT, username_value TEXT, password_element TEXT, password_value BLOB, date_created INTEGER NOT NULL, blacklisted_by_user INTEGER NOT NULL)",
  );
  const login = logins.prepare(
    "INSERT INTO logins (origin_url, username_value, password_value, date_created, blacklisted_by_user) VALUES (?, ?, ?, ?, 0)",
  );
  login.run(
    "https://accounts.example.com/login",
    "alice",
    await encryptLikeChromium(PLAIN_PASSWORD),
    chromiumTime("2026-06-01T09:00:00Z"),
  );
  // A blob with a prefix ArcHarbor does not handle must come through as blank, not as garbage.
  login.run(
    "https://other.example.com",
    "bob",
    new Uint8Array([118, 50, 48, 1, 2, 3, 4]),
    chromiumTime("2026-06-01T09:00:00Z"),
  );
  logins.close();
}

const read = (path: string) => readFileSync(path, "utf8");
const lines = (path: string) =>
  read(path).split(/\r?\n/).filter((l) => l.length > 0);

const tmp = mkdtempSync(join(tmpdir(), "archarbor-smoke-"));
try {
  const current = join(tmp, "current");
  const legacy = join(tmp, "legacy");
  await buildProfile(current, "sidebar-current.json", true);
  await buildProfile(legacy, "sidebar-legacy.json", false);
  const unknown = join(tmp, "unknown");
  await buildProfile(unknown, "sidebar-unknown.json", false);
  const out = join(tmp, "out");

  console.log("\n# scan");
  const scan = await run(["scan", "--arc-dir", current]);
  check("exit code 0", scan.code === 0, scan.err);
  check("nothing is printed on stderr at startup", scan.err === "", scan.err);
  check(
    "reports 2 spaces, 12 links, 7 folders",
    /Spaces:\s+2/.test(scan.out) && /Links:\s+12/.test(scan.out) &&
      /Folders:\s+7/.test(scan.out),
    scan.out,
  );
  check(
    "lists both profiles' data sources",
    /Default \(history, saved passwords\)/.test(scan.out),
    scan.out,
  );

  console.log("\n# export (current format, with passwords)");
  const exp = await run([
    "export",
    "--arc-dir",
    current,
    "--out",
    out,
    "--passwords",
  ], { ARCHARBOR_SAFE_STORAGE_PASSWORD: SECRET });
  check("exit code 0", exp.code === 0, exp.err);
  const all = read(join(out, "bookmarks/all-spaces.html"));
  check(
    "starts as a Netscape bookmarks file",
    all.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>"),
  );
  check(
    "space appears as a top-level folder",
    all.includes("<H3>💼 Work</H3>") && all.includes("<H3>🏠 Personal</H3>"),
  );
  check(
    "nested folders keep their order",
    all.indexOf("<H3>Docs</H3>") < all.indexOf("gamma.pdf") &&
      all.indexOf("gamma.pdf") < all.indexOf("<H3>2026</H3>"),
  );
  check(
    "HTML in titles is escaped",
    all.includes(
      `<A HREF="https://example.com/beta">Beta &lt;b&gt;bold&lt;/b&gt; &amp; "stuff"</A>`,
    ),
  );
  check(
    "last-active time becomes ADD_DATE",
    all.includes(
      `<A HREF="https://example.com/alpha" ADD_DATE="1758307200">Alpha</A>`,
    ),
  );
  check("empty folders are dropped", !all.includes("Empty folder"));
  check(
    "arc:// links are left out of bookmarks",
    !all.includes("arc://internal"),
  );
  check(
    "open tabs deduplicated against pinned",
    all.includes("Delta (open)") && !all.includes("Alpha again (dup)"),
  );
  check(
    "favorites attached to the space with the matching profile",
    all.indexOf("<H3>Favorites</H3>") < all.indexOf("mail.example.com") &&
      all.indexOf("<H3>💼 Work</H3>") < all.indexOf("<H3>Favorites</H3>"),
  );
  check(
    "favorites without a space land in their own folder",
    all.includes("<H3>Favorites (unassigned space)</H3>") &&
      all.includes("Orphan favorite"),
  );
  check(
    "archive grouped by month, newest first, one entry per URL",
    all.indexOf("<H3>Archived</H3>") < all.indexOf("<H3>2027-03</H3>") &&
      all.indexOf("<H3>2027-03</H3>") < all.indexOf("<H3>2026-12</H3>") &&
      all.includes("Archived One (newer)") &&
      !all.includes(">Archived One</A>"),
  );
  check(
    "sidebar title wins over tab title",
    all.includes("Archived Two") && !all.includes("ignored title"),
  );
  check(
    "manually closed tabs are excluded by default",
    !all.includes("Closed by user"),
  );
  check(
    "orphaned archive gets its own folder",
    all.includes("<H3>Archived (unassigned space)</H3>") &&
      all.includes("Orphan Archived"),
  );

  const perSpace = join(out, "bookmarks/per-space");
  const names = [...Deno.readDirSync(perSpace)].map((e) => e.name).sort();
  check(
    "one bookmarks file per space",
    JSON.stringify(names) ===
      JSON.stringify(["01-work.html", "02-personal.html"]),
    JSON.stringify(names),
  );
  const work = read(join(perSpace, "01-work.html"));
  // Chrome and Safari take the first top-level folder of a file, so it must be the only one.
  const topLevel = (html: string) =>
    html.split("\n").filter((l) => l.startsWith("    <DT><H3>")).length;
  check(
    "per-space file holds exactly one top-level folder",
    topLevel(work) === 1 && work.includes("mail.example.com"),
    work,
  );
  check(
    "combined file has a top-level folder per space plus leftovers",
    topLevel(all) === 4,
    String(topLevel(all)),
  );

  const csv = lines(join(out, "data/tabs.csv"));
  check("CSV has a header and 12 rows", csv.length === 13, String(csv.length));
  check(
    "CSV keeps arc:// links that bookmarks drop",
    csv.some((l) => l.includes("arc://internal/settings")),
  );
  check(
    "CSV quotes and doubles embedded quotes",
    csv.includes(
      '💼 Work,,"Beta <b>bold</b> & ""stuff""",https://example.com/beta,Pinned,',
    ),
    csv.join("\n"),
  );

  const md = read(join(out, "data/tabs.md"));
  check(
    "Markdown keeps titles and grouping",
    md.includes("## 💼 Work") &&
      md.includes('- [Beta <b>bold</b> & "stuff"](https://example.com/beta)') &&
      md.includes("- **Docs**"),
  );

  const json = JSON.parse(read(join(out, "data/spaces.json")));
  check(
    "JSON stats agree with the tree",
    json.stats.tabs === 12 && json.stats.folders === 7 &&
      json.spaces.length === 2,
  );

  const history = lines(join(out, "history/Default/history.csv"));
  check(
    "history: 3 rows sorted by visits",
    history.length === 4 &&
      history[1].startsWith(
        "https://docs.example.com,Docs,10,2,2026-12-02T11:30:00.000Z",
      ),
    history.join(" | "),
  );
  check(
    "history: top sites file present",
    existsSync(join(out, "history/Default/top-sites.csv")),
  );

  const pwPath = join(out, "passwords/Default/passwords.csv");
  const pw = read(pwPath);
  check(
    "password decrypted with the Keychain secret",
    pw.includes(
      "accounts.example.com,https://accounts.example.com/login,alice," +
        PLAIN_PASSWORD + ",",
    ),
    pw,
  );
  check(
    "unsupported cipher comes back blank, not garbage",
    pw.includes("other.example.com,https://other.example.com,bob,,"),
  );
  check(
    "password file is owner-only",
    ((Deno.statSync(pwPath).mode ?? 0) & 0o777) === 0o600,
  );
  check(
    "summary states the link count",
    /Links:\s+12/.test(read(join(out, "SUMMARY.txt"))),
  );

  console.log("\n# export (flags)");
  const out2 = join(tmp, "out2");
  const noPw = await run(["export", "--arc-dir", current, "--out", out2]);
  check(
    "no passwords folder unless asked",
    noPw.code === 0 && !existsSync(join(out2, "passwords")),
  );
  const withManual = await run([
    "export",
    "--arc-dir",
    current,
    "--out",
    join(tmp, "out3"),
    "--include-manual-archive",
  ]);
  check(
    "--include-manual-archive adds manually closed tabs",
    withManual.code === 0 &&
      read(join(tmp, "out3/bookmarks/all-spaces.html")).includes(
        "Closed by user",
      ),
  );

  console.log("\n# export (legacy format)");
  const legacyOut = join(tmp, "legacy-out");
  const leg = await run(["export", "--arc-dir", legacy, "--out", legacyOut]);
  check("exit code 0", leg.code === 0, leg.err);
  const reading = read(join(legacyOut, "bookmarks/per-space/01-reading.html"));
  check(
    "parentID links resolved, nested folder kept",
    reading.includes("One") && reading.includes("Sub") &&
      reading.includes("Two") &&
      reading.indexOf("<H3>Sub</H3>") < reading.indexOf("example.net/two"),
  );
  check(
    "open tabs in their own folder",
    reading.includes("<H3>Open tabs</H3>") && reading.includes("Three"),
  );
  check(
    "untitled space gets a fallback name",
    existsSync(join(legacyOut, "bookmarks/per-space/02-space-2.html")) &&
      read(join(legacyOut, "bookmarks/per-space/02-space-2.html")).includes(
        "Four",
      ),
  );
  check("no archive file is fine", !existsSync(join(legacyOut, "history")));

  console.log("\n# export (unrecognised layout)");
  const unknownOut = join(tmp, "unknown-out");
  const unk = await run(["export", "--arc-dir", unknown, "--out", unknownOut]);
  const perSpaceDir = join(unknownOut, "bookmarks/per-space");
  const recoveredName = [...Deno.readDirSync(perSpaceDir)]
    .map((e) => e.name)
    .find((n) => n.endsWith("recovered-links.html"));
  const recovered = recoveredName ? join(perSpaceDir, recoveredName) : "";
  check(
    "unknown layout still recovers every link, deduplicated, in file order",
    unk.code === 0 && existsSync(recovered) &&
      read(recovered).includes("Edu One") &&
      !read(recovered).includes("Edu One again") &&
      read(recovered).indexOf("example.edu/one") <
        read(recovered).indexOf("example.edu/two"),
    unk.out + unk.err,
  );
  check(
    "unknown layout warns and points at doctor",
    unk.err.includes("not one ArcHarbor recognises") &&
      unk.err.includes("archarbor doctor"),
    unk.err,
  );

  console.log("\n# local page");
  // Started the way a user starts it: no command at all, as a double-click would.
  {
    const bin = Deno.env.get("ARCHARBOR_BIN");
    const args = ["--arc-dir", current, "--port", "0"];
    const local = new Deno.Command(bin ?? "deno", {
      args: bin ? args : ["run", "-A", join(ROOT, "src/main.ts"), ...args],
      env: { ARCHARBOR_NO_OPEN: "1" },
      stdout: "piped",
      stderr: "inherit",
    }).spawn();
    const reader = local.stdout.getReader();
    let banner = "";
    while (!/\/\?t=[0-9a-f]{32}/.test(banner)) {
      const { value, done } = await reader.read();
      if (done) break;
      banner += new TextDecoder().decode(value);
    }
    const link = banner.match(
      /http:\/\/127\.0\.0\.1:(\d+)\/\?t=([0-9a-f]{32})/,
    );
    check(
      "no command opens the page and prints a tokenised link",
      link !== null,
      banner,
    );
    if (link) {
      const base = `http://127.0.0.1:${link[1]}`;
      const t = `?t=${link[2]}`;
      check(
        "requests without the token are refused",
        (await fetch(base + "/")).status === 403,
      );
      check(
        "downloads without the token are refused",
        (await fetch(base + "/dl/tabs.csv")).status === 403,
      );
      const home = await fetch(base + "/" + t);
      const homeText = await home.text();
      check(
        "home page lists spaces and carries the export form",
        home.status === 200 && homeText.includes("Your Arc data") &&
          homeText.includes("💼 Work") &&
          homeText.includes(`action="/export${t}"`) &&
          homeText.includes("arc-backup"),
      );
      check(
        "home page says nothing about paying or licences",
        !/paid|licen[cs]e|unlock/i.test(homeText),
      );
      const space = await fetch(base + "/dl/space/space-work.html" + t);
      check(
        "per-space download",
        space.status === 200 && (await space.text()).includes("Alpha"),
      );
      const csvResp = await fetch(base + "/dl/tabs.csv" + t);
      check(
        "CSV download",
        (await csvResp.text()).startsWith(
          "space,folder,title,url,source,last_active_utc",
        ),
      );
      check(
        "unknown path is 404",
        (await fetch(base + "/dl/nope" + t)).status === 404,
      );
      const uiOut = join(tmp, "ui-export");
      const done = await fetch(base + "/export" + t, {
        method: "POST",
        body: new URLSearchParams({ out: uiOut }),
      });
      const doneText = await done.text();
      check(
        "the export button writes the files",
        done.status === 200 && doneText.includes("Export done") &&
          existsSync(join(uiOut, "bookmarks/all-spaces.html")) &&
          existsSync(join(uiOut, "history/Default/history.csv")),
        doneText,
      );
      check(
        "passwords stay out unless the box is ticked",
        !existsSync(join(uiOut, "passwords")),
      );
      const missing = await fetch(base + "/export" + t, {
        method: "POST",
        body: new URLSearchParams({ out: "" }),
      });
      check("export without a folder is refused", missing.status === 400);
    }
    local.kill();
    await local.status;
  }

  console.log("\n# doctor");
  const doc = await run(["doctor", "--arc-dir", current]);
  check(
    "doctor reports shapes and counts",
    doc.code === 0 && /items\s+alternating pairs \(19\)/.test(doc.out) &&
      /spaces\s+alternating pairs \(2\)/.test(doc.out) &&
      /auto 4 · manual 1/.test(doc.out) &&
      /Parse: ok · 2 spaces · 12 links/.test(doc.out),
    doc.out,
  );
  check(
    "doctor prints no space name, link, title or host",
    !/example\.(com|org)|Alpha|Zeta|Mail|Orphan|Work|Personal/.test(doc.out),
    doc.out,
  );
  const docLegacy = await run(["doctor", "--arc-dir", legacy]);
  check(
    "doctor describes the legacy shape",
    docLegacy.code === 0 && /items\s+object list \(5\)/.test(docLegacy.out) &&
      /parentID/.test(docLegacy.out),
    docLegacy.out,
  );
  const badShape = join(tmp, "doctor-bad");
  mkdirSync(badShape, { recursive: true });
  await Deno.writeTextFile(
    join(badShape, "StorableSidebar.json"),
    JSON.stringify({ hello: "world" }),
  );
  const docBad = await run(["doctor", "--arc-dir", badShape]);
  check(
    "doctor explains an unreadable file",
    docBad.code === 1 && /Parse: FAILED/.test(docBad.out) &&
      /Unrecognized StorableSidebar.json/.test(docBad.out),
    docBad.out,
  );
  const docNone = await run(["doctor", "--arc-dir", join(tmp, "nothing-here")]);
  check(
    "doctor without Arc data exits 1",
    docNone.code === 1 && /not found/.test(docNone.out),
  );

  console.log("\n# free: no paid tier, no licence");
  const free = await run(
    [
      "export",
      "--arc-dir",
      current,
      "--out",
      join(tmp, "pw-free"),
      "--passwords",
    ],
    // The test secret keeps this off the real Keychain.
    { ARCHARBOR_SAFE_STORAGE_PASSWORD: SECRET },
  );
  check(
    "--passwords exports without any key",
    free.code === 0 &&
      existsSync(join(tmp, "pw-free/passwords/Default/passwords.csv")),
    free.out + free.err,
  );
  const former = await run(["unlock", "--key", "SOME-KEY-1234"]);
  check(
    "unlock is no longer a command",
    former.code === 2 && former.err.includes("Unknown command"),
    former.out + former.err,
  );
  const former2 = await run(["license"]);
  check(
    "license is no longer a command",
    former2.code === 2 && former2.err.includes("Unknown command"),
    former2.out + former2.err,
  );
  const keyOpt = await run(["scan", "--arc-dir", current, "--key", "K"]);
  check(
    "--key is no longer an option",
    keyOpt.code === 2 && keyOpt.err.includes("Unknown option: --key"),
    keyOpt.out + keyOpt.err,
  );
  const help = await run(["--help"]);
  check(
    "help mentions no paid feature, licence or unlock",
    help.code === 0 && !/paid|licen[cs]e|unlock/i.test(help.out),
  );

  console.log("\n# errors");
  const missing = await run(["scan", "--arc-dir", join(tmp, "does-not-exist")]);
  check(
    "missing data exits 1 with a hint",
    missing.code === 1 && missing.err.includes("No Arc data found"),
  );
  const bogus = await run(["bogus"]);
  check(
    "unknown command exits 2 with usage",
    bogus.code === 2 && bogus.err.includes("USAGE"),
  );
  const dangling = await run(["scan", "--arc-dir"]);
  check(
    "option without value exits 2",
    dangling.code === 2 && dangling.err.includes("needs a value"),
  );
  const unrecognized = join(tmp, "unrecognized");
  mkdirSync(unrecognized, { recursive: true });
  await Deno.writeTextFile(
    join(unrecognized, "StorableSidebar.json"),
    JSON.stringify({ hello: "world" }),
  );
  const bad = await run(["scan", "--arc-dir", unrecognized]);
  check(
    "unknown schema exits 1 with a clear message",
    bad.code === 1 && bad.err.includes("Unrecognized StorableSidebar.json"),
  );
  const version = await run(["--version"]);
  check(
    "--version",
    version.code === 0 && version.out.trim() === manifest.version,
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? "\nsmoke: all checks passed"
    : `\nsmoke: ${failures} check(s) failed`,
);
if (failures !== 0) Deno.exit(1);
