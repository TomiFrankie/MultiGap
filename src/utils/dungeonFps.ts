/**
 * How fast an account runs while it is in the dungeon of Steal An Anime Pack
 * (`DUNGEON_FPS_FIELD` in commands/cpu_control.rs). The FPS are approximate:
 * Roblox reads its own FPS limit only when it starts, so MultiGap limits the CPU.
 */
export const DUNGEON_FPS_FIELD = "DungeonFps";
export const DUNGEON_FPS_CHOICES = ["1", "10", "20", "full"] as const;
export type DungeonFps = (typeof DUNGEON_FPS_CHOICES)[number];
const USUAL: DungeonFps = "1";

export function dungeonFpsOf(fields: Record<string, string> | undefined): DungeonFps {
  const saved = fields?.[DUNGEON_FPS_FIELD]?.trim().toLowerCase();
  return DUNGEON_FPS_CHOICES.find((choice) => choice === saved) ?? USUAL;
}

export function fieldsWithDungeonFps(fields: Record<string, string> | undefined, choice: DungeonFps): Record<string, string> {
  const next = { ...fields };
  if (choice === USUAL) delete next[DUNGEON_FPS_FIELD];
  else next[DUNGEON_FPS_FIELD] = choice;
  return next;
}
