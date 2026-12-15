// Records which git state the embedded SPA was built from.
// The Go server compares this stamp with its own VCS build info at startup so
// a binary built with a stale internal/static/dist refuses to start.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const outFile = path.join(
  repoRoot,
  "internal",
  "static",
  "dist",
  "build-stamp.json",
);

function git(...args) {
  return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" });
}

try {
  const revision = git("rev-parse", "HEAD").trim();
  if (!revision) throw new Error("git rev-parse HEAD returned an empty revision");
  writeFileSync(outFile, `${JSON.stringify({ git_revision: revision }, null, 2)}\n`);
  console.log(`wrote ${path.relative(repoRoot, outFile)} (${revision.slice(0, 7)})`);
} catch (err) {
  console.error(`write-build-stamp: failed to record git state: ${err.message}`);
  process.exit(1);
}
