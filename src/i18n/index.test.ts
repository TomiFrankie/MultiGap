import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import i18n from "./index";

describe("English is the only language", () => {
  it("ships one catalog and starts on it", () => {
    expect(readdirSync(resolve(process.cwd(), "src", "locales"))).toEqual(["en"]);
    expect(i18n.language).toBe("en");
    expect(i18n.options.fallbackLng).toEqual(["en"]);
  });
});

describe("i18n instance", () => {
  it("treats the whole English phrase as the key (no key/ns separators)", () => {
    expect(i18n.options.keySeparator).toBe(false);
    expect(i18n.options.nsSeparator).toBe(false);
    expect(i18n.t("Settings")).toBe("Settings");
    // a phrase with dots and colons is not split into namespaces/sub-keys
    expect(i18n.t("Loading...")).toBe("Loading...");
  });

  it("reports whether a key exists", () => {
    expect(i18n.exists("Settings")).toBe(true);
    expect(i18n.exists("definitely not a translation key")).toBe(false);
  });

  it("interpolates without HTML escaping", () => {
    expect(i18n.t("Added {{name}}", { name: "Tom & Jerry" })).toBe("Added Tom & Jerry");
  });
});
