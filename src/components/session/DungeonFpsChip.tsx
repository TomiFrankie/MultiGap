import { useState } from "react";
import { Gauge } from "lucide-react";
import { isAnimePackPlace } from "../../animePack/teamRunner";
import { useTr } from "../../i18n/text";
import { useStore } from "../../store";
import { DUNGEON_FPS_CHOICES, dungeonFpsOf, fieldsWithDungeonFps, type DungeonFps } from "../../utils/dungeonFps";
import { ChipMenu } from "./ChipMenu";

/** The FPS of an account in the dungeon of Steal An Anime Pack. Only for accounts in that game. */
export function DungeonFpsChip({ userId, name, placeId }: { userId: number; name: string; placeId: number | undefined }) {
  const t = useTr();
  const store = useStore();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const account = store.accounts.find((a) => a.UserID === userId);
  if (!account || store.adoptedClients.has(userId) || !isAnimePackPlace(placeId)) return null;

  const current = dungeonFpsOf(account.Fields);
  const text = (fps: DungeonFps) => (fps === "full" ? t("Full speed") : t("About {{fps}} FPS", { fps }));
  const choose = async (fps: DungeonFps) => {
    setSaving(true);
    setError(null);
    try {
      await store.updateAccount({ ...account, Fields: fieldsWithDungeonFps(account.Fields, fps) });
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ChipMenu
      ariaLabel={`${t("FPS of {{name}} in the dungeon", { name })}: ${text(current)}`}
      title={error ?? t("FPS in the dungeon: {{fps}}. It changes in a few seconds.", { fps: text(current) })}
      menuLabel={t("FPS of {{name}} in the dungeon", { name })}
      options={DUNGEON_FPS_CHOICES.map((fps) => ({ value: fps, label: text(fps), checked: fps === current }))}
      onSelect={(fps) => void choose(fps as DungeonFps)}
      disabled={saving}
      tone={error ? "warn" : "default"}
      testId="dungeon-fps-chip"
    >
      <Gauge size={12} strokeWidth={1.75} aria-hidden="true" />
      <span>{current === "full" ? t("Full") : t("{{fps}} FPS", { fps: current })}</span>
    </ChipMenu>
  );
}
