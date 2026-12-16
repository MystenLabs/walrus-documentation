/**
 * Fresh shallow clones of the docs repos, kept in .data/src/<repo>/.
 *
 * The index is built from these, not from anyone's working checkout: a
 * checkout can be weeks behind or on a branch, and the indexer must never
 * write to it. Cloning uses the GitHub CLI's existing auth when `gh` is
 * installed (some of these repos may be private), plain git otherwise. Both
 * are read-only: the clones are only ever fetched and reset.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

function run(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function isSparse(dir: string): boolean {
  try { return run("git", ["-C", dir, "config", "--get", "core.sparseCheckout"]) === "true"; } catch { return false; }
}

function hasGh(): boolean {
  try {
    run("gh", ["--version"]);
    return true;
  } catch {
    return false;
  }
}

/** Clone `repo` (owner/name) into `dir` at depth 1, or bring an existing clone up to the default branch's head. Returns the commit. */
export function syncRepo(repo: string, dir: string, sparse?: string[]): string {
  // A large repo whose docs are one folder: a blobless, sparse, shallow clone of that folder alone.
  if (sparse?.length && !existsSync(`${dir}/.git`)) {
    mkdirSync(dirname(dir), { recursive: true });
    run("git", ["clone", "--depth", "1", "--filter=blob:none", "--sparse", "--quiet", `https://github.com/${repo}.git`, dir]);
    run("git", ["-C", dir, "sparse-checkout", "set", ...sparse]);
    return run("git", ["-C", dir, "rev-parse", "--short", "HEAD"]);
  }
  if (existsSync(`${dir}/.git`)) {
    // A sparse clone keeps up with the paths its sections now ask for (a section added later adds its folder).
    if (sparse?.length && isSparse(dir)) run("git", ["-C", dir, "sparse-checkout", "set", ...sparse]);
    run("git", ["-C", dir, "fetch", "--depth", "1", "--quiet", "origin", "HEAD"]);
    run("git", ["-C", dir, "reset", "--hard", "--quiet", "FETCH_HEAD"]);
  } else {
    mkdirSync(dirname(dir), { recursive: true });
    if (hasGh()) run("gh", ["repo", "clone", repo, dir, "--", "--depth", "1", "--quiet"]);
    else run("git", ["clone", "--depth", "1", "--quiet", `https://github.com/${repo}.git`, dir]);
  }
  return run("git", ["-C", dir, "rev-parse", "--short", "HEAD"]);
}
