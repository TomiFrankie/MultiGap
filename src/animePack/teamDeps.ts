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

/** The emptiest servers of the game, kept for a moment: Roblox refuses lists asked for too often. */
const LIST_AGE_MS = 8_000;
let listed: { at: number; servers: Promise<ListedServer[]> } | null = null;

function emptiestServers(): Promise<ListedServer[]> {
  if (!listed || Date.now() - listed.at > LIST_AGE_MS) {
    const servers = invoke<ListedServer[]>("list_servers_ranked", {
      placeId: ANIME_PACK_PLACE_ID,
      userId: null,
      preference: "emptiest",
      accounts: 1,
    });
    const entry = { at: Date.now(), servers };
    listed = entry;
    servers.catch(() => {
      if (listed === entry) listed = null;
    });
  }
  return listed.servers;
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
    const fits = (await emptiestServers()).filter((s) => s.playing + seats <= s.maxPlayers && !avoid.has(s.id));
    // A seat to spare, if possible: someone else may come in before the whole team is there.
    const roomy = fits.filter((s) => s.playing + seats < s.maxPlayers);
    const free = (roomy.length ? roomy : fits).slice(0, DRAW_FROM);
    return free.length ? free[Math.floor(Math.random() * free.length)].id : null;
  },
  async room(jobId, seats) {
    const servers = await emptiestServers();
    if (servers.length === 0) return "unknown";
    const server = servers.find((s) => s.id === jobId);
    if (!server) return "unlisted";
    return server.playing + seats <= server.maxPlayers ? "room" : "full";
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
