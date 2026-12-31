import { type UseSettingsReturn } from "../../hooks/useSettings";
import { useTr } from "../../i18n/text";
import { useUpdateToNewest } from "../../hooks/useUpdateToNewest";
import { Toggle } from "../ui/Toggle";
import { SettingsPane } from "./settingsLayout";
import { ActionCard } from "./settingsParts";
import { SettingsGroup } from "./SettingsGroup";

/**
 * Settings › Updates: checagem automática na abertura e o botão que baixa e
 * instala a versão mais nova. A escolha de edição saiu na 3.3.0 (uma edição só). O canal Beta × Stable saiu em
 * 14/11/2026 (o app sempre lê `beta`, que também olha o `stable`).
 */
export function UpdatesTab({ s }: { s: UseSettingsReturn }) {
  const t = useTr();
  const { checking, update } = useUpdateToNewest();

  return (
    <SettingsPane>
      <SettingsGroup id="updates-version-and-edition" title={t("Your version")}>
      <Toggle
        label="Look for updates on their own"
        description="Looks for a new version each time the app opens"
        checked={s.getBool("General", "CheckForUpdates")}
        onChange={(on) => s.setBool("General", "CheckForUpdates", on)}
      />
      <ActionCard
        title={t("Update to the newest version")}
        description={t("Downloads the newest version from GitHub and installs it. MultiGap closes and opens again by itself.")}
        action={checking ? t("Checking...") : t("Update now")}
        onAction={() => void update()}
        disabled={checking}
      />
      </SettingsGroup>
    </SettingsPane>
  );
}
