/**
 * Steal An Anime Pack: puts each team of up to three accounts in the same
 * server and keeps trying until every team is together (or Stop). With the goal
 * "dungeon" the teams take turns: one joins a server and goes into the dungeon,
 * and only then the next one starts, in another server.
 *
 * No React and no Tauri here: the page gives the runner its `TeamDeps`, and the
 * tests give it a fake game. Where an account is comes from Roblox's own log
 * (`get_running_instances`), never from a guess.
 */

export const ANIME_PACK_PLACE_ID = 133151378618377;
/** Where the game sends a party that starts a dungeon. */
export const ANIME_PACK_DUNGEON_PLACE_ID = 132820917432119;
/** In the game itself or in its dungeon. */
export const isAnimePackPlace = (placeId: number | undefined) => placeId === ANIME_PACK_PLACE_ID || placeId === ANIME_PACK_DUNGEON_PLACE_ID;
export const TEAM_SIZE = 3;

/** How long an opened client may take to enter the game. */
const JOIN_WAIT_MS = 90_000;
/** How long a client that clicked Join may take to show up in the friend's server. */
const SWITCH_WAIT_MS = 45_000;
/** Changes of server cut short by the person before the account is reopened instead. */
const MAX_INTERRUPTED = 3;
/** The same, while Roblox waits for the person to confirm they are human. */
const CHALLENGE_WAIT_MS = 5 * 60_000;
const POLL_MS = 2_000;
/** A launch marked as failed can still show up: Roblox may hand it to its own background process. */
const FAILED_GRACE_MS = 15_000;
/** Failed tries on one server before the team moves to another. */
const TRIES_PER_SERVER = 2;
const RETRY_STEP_MS = 15_000;
const RETRY_MAX_MS = 60_000;
/** After a team went in, before the next one starts. */
const NEXT_TEAM_WAIT_MS = 3_000;

export interface Team {
  id: string;
  /** Name of the account group the team came from. */
  group: string;
  userIds: number[];
}

/** An open client. `jobId` is set only while it is inside Steal An Anime Pack. */
export interface OpenClient {
  userId: number;
  jobId: string | null;
  challenge: boolean;
  inDungeon?: boolean;
}

export interface QueueEntry {
  userId: number;
  state: "queued" | "launching" | "done" | "failed" | "cancelled";
  error: string | null;
  updatedAtMs: number;
}

/**
 * Whether a server has the seats asked for. "unlisted" = not among the emptiest
 * servers, so full or nearly; "unknown" = the list could not be read.
 */
export type Room = "room" | "full" | "unlisted" | "unknown";

export interface TeamDeps {
  clients(): Promise<OpenClient[]>;
  queue(): Promise<QueueEntry[]>;
  /** A server with `seats` free, not in `avoid`. `null` = none found. */
  findServer(seats: number, avoid: ReadonlySet<string>): Promise<string | null>;
  room(jobId: string, seats: number): Promise<Room>;
  /** An empty `jobId` lets Roblox pick. With `followUserId` the accounts join that player. */
  launch(userIds: number[], jobId: string, followUserId: number | null): Promise<void>;
  close(userId: number): Promise<void>;
  /**
   * Moves an open client to the server of `friendUserId` without closing it.
   * "clicked" = it asked to join; "interrupted" = the person used the PC meanwhile.
   */
  switchServer(userId: number, friendUserId: number): Promise<"clicked" | "interrupted" | "failed">;
  /** Takes a team that is together into the dungeon, the first account leading. Rejects with the reason. */
  enterDungeon(userIds: number[]): Promise<void>;
  cancel(userId: number): Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export type TeamStatus = "waiting" | "finding" | "joining" | "challenge" | "retrying" | "together" | "entering" | "dungeon" | "dungeonFailed" | "stopped";
export type RunGoal = "together" | "dungeon";

export interface TeamProgress {
  team: Team;
  status: TeamStatus;
  attempt: number;
  /** Accounts seen in the team's server. */
  joined: number[];
  error: string | null;
}

export interface RunState {
  running: boolean;
  teams: TeamProgress[];
}

/** Each group in threes, in list order; only the last team of a group can be smaller. */
export function buildTeams(groups: { key: string; userIds: number[] }[]): Team[] {
  return groups.flatMap(({ key, userIds }) => {
    const teams: Team[] = [];
    for (let i = 0; i < userIds.length; i += TEAM_SIZE) {
      teams.push({ id: `${key}#${i / TEAM_SIZE}`, group: key, userIds: userIds.slice(i, i + TEAM_SIZE) });
    }
    return teams;
  });
}

/** The server with most of the team, skipping `avoid`. A tie goes to the first account's server. */
export function pickAnchor(
  userIds: number[],
  servers: ReadonlyMap<number, string>,
  avoid: ReadonlySet<string>
): { jobId: string; memberId: number; joined: number[] } | null {
  let best: { jobId: string; memberId: number; joined: number[] } | null = null;
  for (const memberId of userIds) {
    const jobId = servers.get(memberId);
    if (!jobId || avoid.has(jobId)) continue;
    const joined = userIds.filter((id) => servers.get(id) === jobId);
    if (!best || joined.length > best.joined.length) best = { jobId, memberId, joined };
  }
  return best;
}

interface TeamMemory {
  avoid: Set<string>;
  failures: Map<string, number>;
  /** Servers this run picked for the team: they had room for everyone. */
  chosen: Set<string>;
  misses: number;
  interrupted: number;
  /** Accounts whose open window could not change server in this run. */
  reopen: Set<number>;
  nextTryAt: number;
}

const NO_SERVERS: ReadonlySet<string> = new Set();
/** What a team keeps showing when the run is over. */
const FINISHED: ReadonlySet<TeamStatus> = new Set(["together", "dungeon", "dungeonFailed"]);

export class TeamRunner {
  private state: RunState = { running: false, teams: [] };
  private listeners = new Set<() => void>();
  private stopping = false;

  getState = (): RunState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(next: RunState) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  private update(id: string, change: Partial<TeamProgress>) {
    this.publish({
      ...this.state,
      teams: this.state.teams.map((row) => (row.team.id === id ? { ...row, ...change } : row)),
    });
  }

  private progress(id: string): TeamProgress {
    return this.state.teams.find((row) => row.team.id === id)!;
  }

  /** Stops trying. Open clients stay open; accounts still in the queue leave it. */
  async stop(deps: TeamDeps): Promise<void> {
    if (!this.state.running) return;
    this.stopping = true;
    for (const { team } of this.state.teams) {
      for (const userId of team.userIds) await deps.cancel(userId).catch(() => {});
    }
  }

  /** Runs until every team reached the goal or `stop`. A second call while running does nothing. */
  async run(chosen: Team[], deps: TeamDeps, goal: RunGoal = "together"): Promise<void> {
    if (this.state.running || chosen.length === 0) return;
    this.stopping = false;
    this.publish({
      running: true,
      teams: chosen.map((team) => ({ team, status: "waiting", attempt: 0, joined: [], error: null })),
    });
    const teams = goal === "dungeon" ? await this.leaveOutFighting(chosen, deps) : chosen;
    try {
      if (goal === "dungeon") await this.enterDungeons(teams, deps);
      else await this.gather(teams, deps);
    } finally {
      this.publish({
        running: false,
        teams: this.state.teams.map((row) => (FINISHED.has(row.status) ? row : { ...row, status: "stopped" })),
      });
    }
  }

  /** Tries until all of `teams` are together, each in one server, or `stop`. Servers in `used` are not chosen. */
  private async gather(teams: Team[], deps: TeamDeps, used: ReadonlySet<string> = NO_SERVERS): Promise<void> {
    const memory = new Map<string, TeamMemory>(
      teams.map((team) => [team.id, { avoid: new Set(used), failures: new Map(), chosen: new Set(), misses: 0, interrupted: 0, reopen: new Set(), nextTryAt: 0 }])
    );
    while (!this.stopping) {
      let tried = false;
      for (const team of teams) {
        if (this.stopping) return;
        const own = memory.get(team.id)!;
        if (this.progress(team.id).status === "together" || own.nextTryAt > deps.now()) continue;
        tried = true;
        await this.tryTeam(team, own, deps);
      }
      if (this.stopping) return;
      if (teams.every((team) => this.progress(team.id).status === "together") && (await this.stillTogether(teams, deps))) return;
      if (!tried) await deps.sleep(1_000);
    }
  }

  /** A team that is already fighting stays where it is: gathering it again would end its run. */
  private async leaveOutFighting(teams: Team[], deps: TeamDeps): Promise<Team[]> {
    const open = await deps.clients().catch((): OpenClient[] => []);
    const fighting = new Set(open.filter((client) => client.inDungeon).map((client) => client.userId));
    return teams.filter((team) => {
      if (!team.userIds.every((id) => fighting.has(id))) return true;
      this.update(team.id, { status: "dungeon", joined: team.userIds });
      return false;
    });
  }

  /**
   * One team at a time, from joining a server to fighting: fewer accounts run at
   * full speed at once, and there is one mouse. A team that does not get into the
   * dungeon does not hold back the next.
   */
  private async enterDungeons(teams: Team[], deps: TeamDeps): Promise<void> {
    const used = new Set<string>();
    for (const [index, team] of teams.entries()) {
      await this.gather([team], deps, used);
      if (this.stopping) return;
      const servers = serversOf(await deps.clients().catch((): OpenClient[] => []));
      for (const id of team.userIds) if (servers.has(id)) used.add(servers.get(id)!);
      this.update(team.id, { status: "entering", error: null });
      try {
        await deps.enterDungeon(team.userIds);
        this.update(team.id, { status: "dungeon" });
        if (index < teams.length - 1) await this.pause(NEXT_TEAM_WAIT_MS, deps);
      } catch (e) {
        if (this.stopping) return;
        this.update(team.id, { status: "dungeonFailed", error: String(e) });
        // The person took the mouse, or no team can go in: the others would end the same way.
        if (e === "focusLost" || e === "pythonMissing" || e === "unavailable") return;
      }
    }
  }

  private async pause(ms: number, deps: TeamDeps): Promise<void> {
    const end = deps.now() + ms;
    while (!this.stopping && deps.now() < end) await deps.sleep(1_000);
  }

  /** An early team may have lost an account while the later ones were joining. */
  private async stillTogether(teams: Team[], deps: TeamDeps): Promise<boolean> {
    let servers: Map<number, string>;
    try {
      servers = serversOf(await deps.clients());
    } catch {
      return true;
    }
    let all = true;
    for (const team of teams) {
      const joined = pickAnchor(team.userIds, servers, NO_SERVERS)?.joined ?? [];
      if (joined.length === team.userIds.length) continue;
      all = false;
      this.update(team.id, { status: "waiting", joined });
    }
    return all;
  }

  private async tryTeam(team: Team, own: TeamMemory, deps: TeamDeps): Promise<void> {
    let error: string | null = null;
    try {
      error = await this.attempt(team, own, deps);
      if (this.progress(team.id).status === "together") return;
    } catch (e) {
      error = String(e);
    }
    if (this.stopping) return;
    own.misses += 1;
    own.nextTryAt = deps.now() + Math.min(own.misses * RETRY_STEP_MS, RETRY_MAX_MS);
    this.update(team.id, { status: "retrying", error });
  }

  /** One try. Returns Roblox's or the queue's reason when an account could not open. */
  private async attempt(team: Team, own: TeamMemory, deps: TeamDeps): Promise<string | null> {
    const { userIds } = team;
    let open = await deps.clients();
    if (this.settle(team, open)) return null;

    this.update(team.id, { attempt: this.progress(team.id).attempt + 1, error: null });
    const anchor = await this.pickAnchorWithRoom(team, open, own, deps);
    if (this.stopping) return null;
    let jobId = anchor?.jobId ?? "";
    let movers = userIds.filter((id) => !anchor?.joined.includes(id));
    // By server ID first; when that fails, by following the friend already there.
    const follow = anchor && (own.failures.get(anchor.jobId) ?? 0) % 2 === 1 ? anchor.memberId : null;
    if (!anchor) {
      this.update(team.id, { status: "finding", joined: [] });
      const taken = new Set(own.avoid);
      for (const client of open) if (client.jobId) taken.add(client.jobId);
      jobId = (await deps.findServer(userIds.length, taken).catch(() => null)) ?? "";
      // No server listed, or open windows to keep: one account goes in first and the rest join it there.
      const isOpen = (id: number) => open.some((client) => client.userId === id);
      if (!jobId || userIds.some(isOpen)) movers = [userIds.find((id) => !isOpen(id)) ?? userIds[0]];
      if (this.stopping) return null;
      if (jobId) own.chosen.add(jobId);
    }

    this.update(team.id, { status: "joining", joined: anchor?.joined ?? [] });
    if (anchor) {
      const moved = await this.changeServers(team, movers, anchor, open, own, deps);
      if (this.stopping || moved === "interrupted") return null;
      if (moved === "full") return this.attempt(team, own, deps);
      movers = movers.filter((id) => !moved.includes(id));
      if (movers.length === 0) {
        this.settle(team, await deps.clients());
        return null;
      }
    }
    open = await deps.clients();
    for (const client of open) if (movers.includes(client.userId)) await deps.close(client.userId);
    if (this.stopping) return null;
    const startedAt = deps.now();
    await deps.launch(movers, jobId, follow);
    const error = await this.waitForJoin(team, movers, startedAt, deps);

    open = await deps.clients();
    if (this.stopping || this.settle(team, open)) return null;
    const servers = serversOf(open);
    if (!anchor && movers.length < userIds.length) {
      // The first account is in: no reason to wait before the others join it.
      const landed = servers.get(movers[0]);
      if (landed) {
        own.avoid.delete(landed);
        own.failures.delete(landed);
        own.chosen.add(landed);
        return this.attempt(team, own, deps);
      }
    }
    if (!jobId) return error;
    if (!error) {
      const failures = this.countFailure(jobId, own);
      const empty = !userIds.some((id) => servers.get(id) === jobId);
      if (empty || failures >= TRIES_PER_SERVER || (await this.looksFull(jobId, 1, own, deps))) own.avoid.add(jobId);
    }
    return error;
  }

  private countFailure(jobId: string, own: TeamMemory): number {
    const failures = (own.failures.get(jobId) ?? 0) + 1;
    own.failures.set(jobId, failures);
    return failures;
  }

  /**
   * After an account did not get in. A server this run picked is given up only when the list says it is full: with the team
   * inside it is no longer among the emptiest ones.
   */
  private async looksFull(jobId: string, seats: number, own: TeamMemory, deps: TeamDeps): Promise<boolean> {
    const room = await deps.room(jobId, seats).catch((): Room => "unknown");
    return room === "full" || (room === "unlisted" && !own.chosen.has(jobId));
  }

  /** Where the team already is, if the others can fit there. Servers hold few players, so most are full. */
  private async pickAnchorWithRoom(team: Team, open: OpenClient[], own: TeamMemory, deps: TeamDeps) {
    for (;;) {
      const anchor = pickAnchor(team.userIds, serversOf(open), own.avoid);
      if (!anchor || this.stopping || own.chosen.has(anchor.jobId)) return anchor;
      const missing = team.userIds.length - anchor.joined.length;
      // One seat may be free in a server that is not listed: worth one try.
      const room = await deps.room(anchor.jobId, missing).catch((): Room => "unknown");
      if (room !== "full" && !(room === "unlisted" && missing > 1)) return anchor;
      own.avoid.add(anchor.jobId);
    }
  }

  /** Changes the server of the open windows, one at a time. Returns who got there; "full" = the team needs another server. */
  private async changeServers(
    team: Team,
    movers: number[],
    anchor: { jobId: string; memberId: number },
    open: OpenClient[],
    own: TeamMemory,
    deps: TeamDeps
  ): Promise<number[] | "interrupted" | "full"> {
    const moved: number[] = [];
    for (const userId of movers) {
      if (own.reopen.has(userId) || !open.some((client) => client.userId === userId)) continue;
      const result = await deps.switchServer(userId, anchor.memberId);
      if (this.stopping) return moved;
      if (result === "interrupted") {
        own.interrupted += 1;
        if (own.interrupted < MAX_INTERRUPTED) return "interrupted";
      }
      if (result !== "clicked") {
        own.reopen.add(userId);
        continue;
      }
      if (await this.waitForSwitch(team, userId, anchor.jobId, deps)) {
        moved.push(userId);
        continue;
      }
      if (this.stopping) return moved;
      this.countFailure(anchor.jobId, own);
      if (await this.looksFull(anchor.jobId, 1, own, deps)) {
        own.avoid.add(anchor.jobId);
        return "full";
      }
    }
    return moved;
  }

  private async waitForSwitch(team: Team, userId: number, jobId: string, deps: TeamDeps): Promise<boolean> {
    const startedAt = deps.now();
    let deadline = startedAt + SWITCH_WAIT_MS;
    while (!this.stopping && deps.now() < deadline) {
      const open = await deps.clients();
      const client = open.find((row) => row.userId === userId);
      if (!client) return false;
      if (client.jobId === jobId) {
        this.settle(team, open);
        return true;
      }
      if (client.challenge && deps.now() - startedAt < CHALLENGE_WAIT_MS) deadline = deps.now() + SWITCH_WAIT_MS;
      this.update(team.id, { status: client.challenge ? "challenge" : "joining" });
      await deps.sleep(POLL_MS);
    }
    return false;
  }

  /** Publishes who is in the team's server; `true` = everyone. */
  private settle(team: Team, open: OpenClient[]): boolean {
    const joined = pickAnchor(team.userIds, serversOf(open), NO_SERVERS)?.joined ?? [];
    const together = joined.length === team.userIds.length;
    this.update(team.id, together ? { status: "together", joined, error: null } : { joined });
    return together;
  }

  private async waitForJoin(team: Team, movers: number[], startedAt: number, deps: TeamDeps): Promise<string | null> {
    let deadline = deps.now() + JOIN_WAIT_MS;
    let challengeSince: number | null = null;
    let error: string | null = null;
    while (!this.stopping && deps.now() < deadline) {
      const open = new Map((await deps.clients()).map((client) => [client.userId, client]));
      const queue = new Map(
        (await deps.queue()).filter((entry) => entry.updatedAtMs >= startedAt).map((entry) => [entry.userId, entry])
      );
      let waiting = false;
      error = null;
      let challenged = false;
      for (const userId of movers) {
        if (open.get(userId)?.jobId) continue;
        const entry = queue.get(userId);
        if (entry?.state === "failed" || entry?.state === "cancelled") {
          error = entry.error ?? error;
          const settled = entry.state === "cancelled" || deps.now() - entry.updatedAtMs > FAILED_GRACE_MS;
          if (settled && !open.has(userId)) continue;
        }
        waiting = true;
        if (entry?.state === "queued" || entry?.state === "launching") deadline = deps.now() + JOIN_WAIT_MS;
        if (open.get(userId)?.challenge) challenged = true;
      }
      if (!waiting) break;
      if (challenged) {
        challengeSince ??= deps.now();
        if (deps.now() - challengeSince < CHALLENGE_WAIT_MS) deadline = deps.now() + JOIN_WAIT_MS;
      }
      this.update(team.id, { status: challenged ? "challenge" : "joining" });
      await deps.sleep(POLL_MS);
    }
    return error;
  }
}

function serversOf(open: OpenClient[]): Map<number, string> {
  return new Map(open.flatMap((client) => (client.jobId ? [[client.userId, client.jobId] as const] : [])));
}
