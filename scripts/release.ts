/**
 * Publishes a MultiGap version: `bun run release`.
 *
 * Builds and signs the installer on this PC, writes the `latest.json` that the
 * update button reads, and creates the GitHub release. `--build-only` stops
 * before GitHub and leaves the files in `<target>/publish`.
 *
 * Needs the private signing key (`~/.tauri/multigap.key`, or the path in
 * `MULTIGAP_SIGNING_KEY`) and its password, in the same path plus `.password`. Installed copies only accept updates signed with it:
 * lose them and they can never update again. They must never enter the repository.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { INSTALLER_NAME, versionProblem, updateManifest } from "./releaseManifest";

const ROOT = join(import.meta.dir, "..");
const buildOnly = process.argv.includes("--build-only");

function fail(message: string): never {
  console.error(`Release stopped: ${message}`);
  process.exit(1);
}

function read(command: string[]): string {
  const run = Bun.spawnSync(command, { cwd: ROOT, stderr: "inherit" });
  if (!run.success) fail(`${command.slice(0, 3).join(" ")} failed.`);
  return run.stdout.toString().trim();
}

const text = (path: string) => readFileSync(join(ROOT, path), "utf8");
const version: string = JSON.parse(text("package.json")).version;
const problem = versionProblem(version, JSON.parse(text("src-tauri/tauri.conf.json")).version, text("src-tauri/Cargo.toml"));
if (problem) fail(problem);
const tag = `v${version}`;

const notesPath = join(ROOT, "release-notes", `${tag}.md`);
if (!existsSync(notesPath)) fail(`write the notes in release-notes/${tag}.md first.`);
const keyPath = process.env.MULTIGAP_SIGNING_KEY ?? join(homedir(), ".tauri", "multigap.key");
const passwordPath = `${keyPath}.password`;
for (const path of [keyPath, passwordPath]) if (!existsSync(path)) fail(`the signing key needs ${path}.`);

if (!buildOnly) {
  if (!Bun.which("gh")) fail("the GitHub CLI (gh) is not installed.");
  read(["gh", "auth", "status"]);
  if (read(["git", "status", "--porcelain"])) fail("there are uncommitted changes.");
  read(["git", "fetch", "origin", "main", "--tags"]);
  if (read(["git", "rev-parse", "HEAD"]) !== read(["git", "rev-parse", "FETCH_HEAD"])) fail("this commit is not the main branch on GitHub.");
  if (read(["git", "tag", "--list", tag])) fail(`${tag} was already released. Raise the version first.`);
}

/** The project's Tauri CLI, with its output on the screen. */
const tauri = (...args: string[]) =>
  Bun.spawnSync([process.execPath, "scripts/tauri-cli.ts", ...args], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: readFileSync(passwordPath, "utf8").trim() },
  }).success;

if (!tauri("build")) fail("the build failed.");

const target = process.env.CARGO_TARGET_DIR ?? join(ROOT, "src-tauri", "target");
const msi = join(target, "release", "bundle", "msi", `MultiGap_${version}_x64_en-US.msi`);
if (!existsSync(msi)) fail(`the installer is not in ${msi}.`);
// Signed apart from the build, so a plain `bun run tauri build` never needs the key.
rmSync(`${msi}.sig`, { force: true });
if (!tauri("signer", "sign", "-f", keyPath, msi) || !existsSync(`${msi}.sig`)) fail("the installer could not be signed.");

const out = join(target, "publish");
mkdirSync(out, { recursive: true });
const installer = join(out, INSTALLER_NAME);
const manifest = join(out, "latest.json");
copyFileSync(msi, installer);
writeFileSync(
  manifest,
  JSON.stringify(updateManifest(version, readFileSync(notesPath, "utf8"), readFileSync(`${msi}.sig`, "utf8"), new Date()), null, 2),
);
console.log(`Ready: ${installer}\nReady: ${manifest}`);

if (!buildOnly) {
  const url = read(["gh", "release", "create", tag, installer, manifest, "--target", read(["git", "rev-parse", "HEAD"]), "--title", `MultiGap ${version}`, "--notes-file", notesPath, "--latest"]);
  console.log(`Published: ${url}`);
}
