import { invoke } from "@tauri-apps/api/core";
import type { LaunchQueuePayload } from "../types";
import { ANIME_PACK_DUNGEON_PLACE_ID, ANIME_PACK_PLACE_ID, TeamRunner, type TeamDeps } from "./teamRunner";

/** The part of a `get_running_instances` row read here (snake_case, as the backend sends it). */
interface RunningRow {
  user_id: number;
  joined?: { place_id: number; job_id: string } | null;
  health?: { challenge?: boolean } | null;
}

interface ListedServer {
  id: string;
  playing: number;
  maxPlayers: number;
}

/** Draws among the best few, so two tries in a row do not race for the same server. */
const DRAW_FROM = 10;

export const tauriTeamDeps: TeamDeps = {
  async clients() {
    const rows = await invoke<RunningRow[]>("get_running_instances");
    return rows.map((row) => ({
      userId: row.user_id,
      jobId: row.joined?.place_id === ANIME_PACK_PLACE_ID ? row.joined.job_id : null,
      challenge: row.health?.challenge === true,
      inDungeon: row.joined?.place_id === ANIME_PACK_DUNGEON_PLACE_ID,
    }));
  },
  async queue() {
    return (await invoke<LaunchQueuePayload>("get_launch_queue")).entries;
  },
  async findServer(seats, avoid) {
    const servers = await invoke<ListedServer[]>("list_servers_ranked", {
      placeId: ANIME_PACK_PLACE_ID,
      userId: null,
      preference: "bestfit",
      accounts: seats,
    });
    const free = servers.filter((s) => s.playing + seats <= s.maxPlayers && !avoid.has(s.id)).slice(0, DRAW_FROM);
    return free.length ? free[Math.floor(Math.random() * free.length)].id : null;
  },
  async launch(userIds, jobId, followUserId) {
    await invoke("launch_multiple", {
      userIds,
      placeId: ANIME_PACK_PLACE_ID,
      jobId: followUserId ? "" : jobId,
      launchData: "",
      shuffleJob: false,
      followUserId,
      askRobloxUpdate: false,
    });
  },
  async close(userId) {
    await invoke("cmd_kill_roblox", { userId });
  },
  async switchServer(userId, friendUserId) {
    try {
      await invoke("switch_server_in_window", { userId, friendUserId });
      return "clicked";
    } catch (e) {
      return e === "focusLost" || e === "cancelled" ? "interrupted" : "failed";
    }
  },
  async enterDungeon(userIds) {
    await invoke("enter_dungeon", { userIds });
  },
  async cancel(userId) {
    await invoke("cancel_dungeon_run").catch(() => {});
    await invoke("cancel_server_switch").catch(() => {});
    await invoke("cancel_account_launch", { userId });
  },
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
};

/** One for the whole app: leaving the page does not stop it. */
export const animePackRunner = new TeamRunner();
