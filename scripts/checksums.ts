// Writes dist/SHA256SUMS.txt next to every release artifact, in a form `shasum -c` accepts.
//   deno task package
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../dist", import.meta.url));
const OUTPUT = "SHA256SUMS.txt";

const names = readdirSync(dir)
  .filter((name) => name !== OUTPUT && statSync(join(dir, name)).isFile())
  .sort();
if (names.length === 0) {
  console.error(`No artifacts in ${dir}. Run the build tasks first.`);
  Deno.exit(1);
}
const lines = names.map((name) => {
  const digest = createHash("sha256").update(readFileSync(join(dir, name)))
    .digest("hex");
  return `${digest}  ${name}`;
});
writeFileSync(join(dir, OUTPUT), lines.join("\n") + "\n");
console.log(lines.join("\n"));
