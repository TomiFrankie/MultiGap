import { useCallback, useState } from "react";
import { ENABLE_PYTHON_SCRIPTS } from "../../featureFlags";

export const PYTHON_PAGE_INTRO = (
  <>
    <span className="block text-[var(--panel-fg)] opacity-80">
      Python automation for the Roblox windows of your accounts
    </span>
    <span className="block mt-0.5">
      Scripts read pixels, find images and send keys and clicks to one window at a time. They do not inject code and do
      not read the game&apos;s memory.
    </span>
  </>
);

export type ScriptsMode = "python" | "javascript";

/** Where the choice is remembered (per viewer, in the webview only). */
export const SCRIPTS_MODE_STORAGE_KEY = "ram_scripts_mode";

function readStoredMode(): ScriptsMode {
  try {
    return window.localStorage.getItem(SCRIPTS_MODE_STORAGE_KEY) === "python" ? "python" : "javascript";
  } catch {
    return "javascript";
  }
}

/**
 * The mode of the Scripts page. JavaScript is the default so the page behaves
 * exactly as before until someone switches; with the feature flag off it is
 * always JavaScript, whatever is stored.
 */
export function useScriptsMode(enabled: boolean = ENABLE_PYTHON_SCRIPTS): [ScriptsMode, (mode: ScriptsMode) => void] {
  const [stored, setStored] = useState<ScriptsMode>(readStoredMode);
  const setMode = useCallback((next: ScriptsMode) => {
    setStored(next);
    try {
      window.localStorage.setItem(SCRIPTS_MODE_STORAGE_KEY, next);
    } catch {
      // Private window or blocked storage: the choice just lasts until reload.
    }
  }, []);
  return [enabled ? stored : "javascript", setMode];
}
