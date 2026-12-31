import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INSTALLER_NAME, updateManifest, versionProblem } from "./releaseManifest";

const read = (path: string) => readFileSync(path, "utf8");

describe("release", () => {
  it("the three version files agree", () => {
    const app = JSON.parse(read("package.json")).version;
    expect(versionProblem(app, JSON.parse(read("src-tauri/tauri.conf.json")).version, read("src-tauri/Cargo.toml"))).toBeNull();
  });

  it("refuses versions that differ or that are not x.y.z", () => {
    expect(versionProblem("3.1.0", "3.0.0", 'version = "3.1.0"')).toMatch(/differ/);
    expect(versionProblem("3.1", "3.1", 'version = "3.1"')).toMatch(/not a version/);
  });

  it("points the update to the installer of its own release", () => {
    const manifest = updateManifest("3.1.0", " notes \n", "sig\n", new Date(0));
    expect(manifest).toEqual({
      version: "3.1.0",
      notes: "notes",
      pub_date: "1970-01-01T00:00:00.000Z",
      platforms: {
        "windows-x86_64": { signature: "sig", url: "https://github.com/TomiFrankie/MultiGap/releases/download/v3.1.0/MultiGap-Setup.msi" },
      },
    });
  });

  it("the README links to the newest installer", () => {
    expect(read("README.md")).toContain(`https://github.com/TomiFrankie/MultiGap/releases/latest/download/${INSTALLER_NAME}`);
  });
});
