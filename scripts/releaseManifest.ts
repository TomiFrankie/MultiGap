/** The pure part of `bun run release`: names, versions and the update manifest. */
import { REPO_URL } from "../src/repo";

/** Same name in every release, so the README download link never changes. */
export const INSTALLER_NAME = "MultiGap-Setup.msi";

/** Why these versions cannot be released, or `null`. The updater compares them as x.y.z. */
export function versionProblem(app: string, tauri: string, cargoToml: string): string | null {
  const cargo = /^version = "([^"]+)"/m.exec(cargoToml)?.[1];
  if (app !== tauri || app !== cargo) return `the versions differ: package.json ${app}, tauri.conf.json ${tauri}, Cargo.toml ${cargo}.`;
  return /^\d+\.\d+\.\d+$/.test(app) ? null : `${app} is not a version like 3.1.0.`;
}

/** What installed copies read to find, download and verify the newest version. */
export function updateManifest(version: string, notes: string, signature: string, date: Date) {
  return {
    version,
    notes: notes.trim(),
    pub_date: date.toISOString(),
    platforms: {
      "windows-x86_64": { signature: signature.trim(), url: `${REPO_URL}/releases/download/v${version}/${INSTALLER_NAME}` },
    },
  };
}
