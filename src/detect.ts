import { existsSync, readdirSync, statSync } from "node:fs";

export interface ProfileInfo {
  name: string;
  dir: string;
  history?: string;
  loginData?: string;
}

export interface ArcLocation {
  /** Directory holding StorableSidebar.json. */
  root: string;
  sidebar: string;
  archive: string | null;
  profiles: ProfileInfo[];
}

function join(...parts: string[]): string {
  return Deno.build.os === "windows" ? parts.join("\\") : parts.join("/");
}

/** The home folder, read from the environment so the binary needs no system-info permission. */
export function homeDir(): string {
  return Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? Deno.cwd();
}

/** Where Arc kept its data on this OS. Windows installs are packaged, hence the glob-like prefix. */
export function defaultRoots(): string[] {
  if (Deno.build.os === "windows") {
    const local = Deno.env.get("LOCALAPPDATA");
    if (!local) return [];
    const packages = join(local, "Packages");
    try {
      return readdirSync(packages)
        .filter((name) => name.startsWith("TheBrowserCompany.Arc"))
        .map((name) => join(packages, name, "LocalCache", "Local", "Arc"));
    } catch {
      return [];
    }
  }
  const home = Deno.env.get("HOME");
  return home ? [join(home, "Library", "Application Support", "Arc")] : [];
}

/** First candidate that actually holds Arc's sidebar, plus the Chromium profiles beside it. */
export function locate(arcDir?: string): ArcLocation | null {
  for (const root of arcDir ? [arcDir] : defaultRoots()) {
    const sidebar = join(root, "StorableSidebar.json");
    if (!existsSync(sidebar)) continue;
    const archive = join(root, "StorableArchiveItems.json");
    return {
      root,
      sidebar,
      archive: existsSync(archive) ? archive : null,
      profiles: findProfiles(join(root, "User Data")),
    };
  }
  return null;
}

/** Arc gives every Space its own Chromium profile: `Default`, `Profile 1`, `Profile 2`, … */
function findProfiles(userDataDir: string): ProfileInfo[] {
  if (!existsSync(userDataDir)) return [];
  const out: ProfileInfo[] = [];
  for (const name of readdirSync(userDataDir)) {
    if (name !== "Default" && !/^Profile \d+$/.test(name)) continue;
    const dir = join(userDataDir, name);
    if (!statSync(dir).isDirectory()) continue;
    const file = (candidate: string) => {
      const path = join(dir, candidate);
      return existsSync(path) ? path : undefined;
    };
    out.push({
      name,
      dir,
      history: file("History"),
      loginData: file("Login Data"),
    });
  }
  return out;
}
