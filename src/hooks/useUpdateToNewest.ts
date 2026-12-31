import { useCallback, useRef, useState } from "react";
import { useStore } from "../store";

/**
 * "Update to the newest version": one click checks, downloads and installs.
 * The update window shows the progress; with nothing newer, a toast says so.
 */
export function useUpdateToNewest(): { checking: boolean; update: () => Promise<void> } {
  const { checkForUpdates, runningFeatureChannel } = useStore();
  const [checking, setChecking] = useState(false);
  const running = useRef(false);

  const update = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    try {
      await checkForUpdates(true, { featureChannel: runningFeatureChannel ?? "standard" }, { autoInstall: true });
    } catch {
      // The store already shows the result.
    } finally {
      running.current = false;
      setChecking(false);
    }
  }, [checkForUpdates, runningFeatureChannel]);

  return { checking, update };
}
