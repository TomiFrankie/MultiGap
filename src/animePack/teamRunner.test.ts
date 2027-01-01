import { describe, expect, it } from "vitest";
import { TeamRunner, buildTeams, pickAnchor, type OpenClient, type QueueEntry, type Room, type Team, type TeamDeps } from "./teamRunner";

/** A fake Roblox: time only moves when the runner sleeps. */
function fakeGame(options: {
  free?: (string | null)[];
  /** Where a launch really lands: the asked server unless this says otherwise. `null` = never enters. */
  land?: (userId: number, jobId: string, follow: number | null, nth: number) => string | null;
  start?: Record<number, string>;
  failWith?: (userId: number, nth: number) => string | null;
  onSleep?: (now: number) => void;
  /** Rejects with what it returns; `null` = the team got in. */
  onDungeon?: (userIds: number[]) => string | null;
  fighting?: number[];
  room?: (jobId: string, seats: number) => Room;
  /** What a change of server in the open window answers; it works unless this says otherwise. */
  onSwitch?: (userId: number, nth: number) => "clicked" | "interrupted" | "failed" | "lost";
}) {
  let now = 0;
  const open = new Map<number, string | null>(Object.entries(options.start ?? {}).map(([id, job]) => [Number(id), job]));
  const queue = new Map<number, QueueEntry>();
  const launches: { userIds: number[]; jobId: string; follow: number | null }[] = [];
  const closed: number[] = [];
  const switched: [number, number][] = [];
  const cancelled: number[] = [];
  const dungeons: number[][] = [];
  const asked: string[][] = [];
  const nth = new Map<number, number>();
  const free = [...(options.free ?? [])];
  const deps: TeamDeps = {
    clients: async () => [...open].map(([userId, jobId]): OpenClient => ({
      userId,
      jobId,
      challenge: false,
      inDungeon: options.fighting?.includes(userId) ?? false,
    })),
    queue: async () => [...queue.values()],
    findServer: async (_seats, avoid) => {
      asked.push([...avoid]);
      return free.shift() ?? null;
    },
    room: async (jobId, seats) => options.room?.(jobId, seats) ?? "unknown",
    launch: async (userIds, jobId, follow) => {
      launches.push({ userIds, jobId, follow });
      for (const userId of userIds) {
        const count = (nth.get(userId) ?? 0) + 1;
        nth.set(userId, count);
        const error = options.failWith?.(userId, count) ?? null;
        queue.set(userId, { userId, state: error ? "failed" : "done", error, updatedAtMs: now });
        if (!error) open.set(userId, options.land ? options.land(userId, jobId, follow, count) : jobId || "roblox-pick");
      }
    },
    close: async (userId) => {
      closed.push(userId);
      open.delete(userId);
    },
    switchServer: async (userId, friendUserId) => {
      switched.push([userId, friendUserId]);
      const answer = options.onSwitch?.(userId, switched.length) ?? "clicked";
      if (answer === "clicked") open.set(userId, open.get(friendUserId) ?? null);
      return answer === "lost" ? "clicked" : answer;
    },
    enterDungeon: async (userIds) => {
      dungeons.push(userIds);
      const error = options.onDungeon?.(userIds) ?? null;
      if (error) throw error;
    },
    cancel: async (userId) => void cancelled.push(userId),
    now: () => now,
    sleep: async (ms) => {
      now += ms;
      if (now > 3_600_000) throw new Error("ran for an hour");
      options.onSleep?.(now);
    },
  };
  return { deps, launches, closed, switched, cancelled, dungeons, asked, open, now: () => now };
}

const team = (...userIds: number[]): Team => ({ id: userIds.join("-"), group: "G", userIds });

describe("buildTeams", () => {
  it("splits each group in threes, and only the last team of a group is smaller", () => {
    const teams = buildTeams([
      { key: "A", userIds: [1, 2, 3, 4, 5] },
      { key: "B", userIds: [6] },
      { key: "C", userIds: [] },
    ]);
    expect(teams.map((t) => [t.group, t.userIds])).toEqual([["A", [1, 2, 3]], ["A", [4, 5]], ["B", [6]]]);
    expect(new Set(teams.map((t) => t.id)).size).toBe(3);
  });
});

describe("pickAnchor", () => {
  it("takes the server with most of the team and skips the ones given up on", () => {
    const servers = new Map([[1, "x"], [2, "y"], [3, "y"]]);
    expect(pickAnchor([1, 2, 3], servers, new Set())).toEqual({ jobId: "y", memberId: 2, joined: [2, 3] });
    expect(pickAnchor([1, 2, 3], servers, new Set(["y"]))?.jobId).toBe("x");
    expect(pickAnchor([1], new Map(), new Set())).toBeNull();
  });
});

describe("TeamRunner, dungeon", () => {
  const statuses = (runner: TeamRunner) => runner.getState().teams.map((row) => row.status);
  const start = { 1: "a", 2: "a", 3: "b", 4: "b" };

  it("takes the teams in one by one, and only when asked", async () => {
    const game = fakeGame({ start });
    const runner = new TeamRunner();
    await runner.run([team(1, 2), team(3, 4)], game.deps);
    expect(game.dungeons).toEqual([]);
    await runner.run([team(1, 2), team(3, 4)], game.deps, "dungeon");
    expect(game.dungeons).toEqual([[1, 2], [3, 4]]);
    expect(statuses(runner)).toEqual(["dungeon", "dungeon"]);
  });

  it("a team that fails does not hold back the next, but the person taking the mouse ends the run", async () => {
    const failing = (error: string) => fakeGame({ start, onDungeon: (ids) => (ids[0] === 1 ? error : null) });
    const runner = new TeamRunner();
    await runner.run([team(1, 2), team(3, 4)], failing("no party").deps, "dungeon");
    expect(statuses(runner)).toEqual(["dungeonFailed", "dungeon"]);
    expect(runner.getState().teams[0].error).toBe("no party");
    const taken = failing("focusLost");
    await runner.run([team(1, 2), team(3, 4)], taken.deps, "dungeon");
    expect(taken.dungeons).toEqual([[1, 2]]);
    expect(statuses(runner)).toEqual(["dungeonFailed", "stopped"]);
  });

  it("the next team opens only after the one before is in the dungeon, in another server", async () => {
    const steps: string[] = [];
    const game = fakeGame({ free: ["s1", "s2"], onDungeon: (ids) => (steps.push(`in ${ids} at ${game.now()}`), ids.forEach((id) => game.open.set(id, null)), null) });
    const launch = game.deps.launch;
    game.deps.launch = async (ids, ...rest) => (steps.push(`open ${ids} at ${game.now()}`), launch(ids, ...rest));
    await new TeamRunner().run([team(1, 2), team(3, 4)], game.deps, "dungeon");
    expect(steps).toEqual(["open 1,2 at 0", "in 1,2 at 0", "open 3,4 at 3000", "in 3,4 at 3000"]);
    expect(game.asked[1]).toContain("s1");
    // No wait after the last team.
    expect(game.now()).toBe(3_000);
  });

  it("an account waiting in the server of the team before is not the meeting point", async () => {
    const game = fakeGame({ start: { 1: "a", 2: "a", 3: "a", 4: "b" } });
    await new TeamRunner().run([team(1, 2), team(3, 4)], game.deps, "dungeon");
    expect(game.switched).toEqual([[3, 4]]);
  });

  it("Stop between two teams leaves the next team alone", async () => {
    const runner = new TeamRunner();
    const game = fakeGame({ start, onSleep: () => void runner.stop(game.deps) });
    await runner.run([team(1, 2), team(3, 4)], game.deps, "dungeon");
    expect(game.dungeons).toEqual([[1, 2]]);
    expect(statuses(runner)).toEqual(["dungeon", "stopped"]);
  });

  it("leaves a team that is already fighting alone", async () => {
    const game = fakeGame({ start, fighting: [1, 2] });
    const runner = new TeamRunner();
    await runner.run([team(1, 2), team(3, 4)], game.deps, "dungeon");
    expect(game.dungeons).toEqual([[3, 4]]);
    expect(statuses(runner)).toEqual(["dungeon", "dungeon"]);
  });
});

describe("TeamRunner", () => {
  it("sends the whole team to one server with room", async () => {
    const game = fakeGame({ free: ["s1"] });
    const runner = new TeamRunner();
    await runner.run([team(1, 2, 3)], game.deps);
    expect(game.launches).toEqual([{ userIds: [1, 2, 3], jobId: "s1", follow: null }]);
    expect(runner.getState()).toMatchObject({ running: false, teams: [{ status: "together", joined: [1, 2, 3] }] });
  });

  it("does not touch a team that is already together", async () => {
    const game = fakeGame({ start: { 1: "s", 2: "s", 3: "s" } });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect(game.launches).toEqual([]);
    expect(game.closed).toEqual([]);
  });

  it("moves the account that landed elsewhere in its open window, closing nothing", async () => {
    const game = fakeGame({ free: ["s1"], land: (id, job) => (id === 3 ? "other" : job) });
    const runner = new TeamRunner();
    await runner.run([team(1, 2, 3)], game.deps);
    expect(game.switched).toEqual([[3, 1]]);
    expect(game.launches).toHaveLength(1);
    expect(game.closed).toEqual([]);
    expect(runner.getState().teams[0].status).toBe("together");
  });

  it("with every account open outside the game, reopens one and moves the others in their windows", async () => {
    const game = fakeGame({ free: ["s1"], start: { 1: null as never, 2: null as never, 3: null as never } });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect(game.launches).toEqual([{ userIds: [1], jobId: "s1", follow: null }]);
    expect(game.closed).toEqual([1]);
    expect(game.switched).toEqual([[2, 1], [3, 1]]);
  });

  it("an account that is not open goes first, so no window closes", async () => {
    const game = fakeGame({ free: ["s1"], start: { 1: null as never, 2: null as never } });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect(game.launches).toEqual([{ userIds: [3], jobId: "s1", follow: null }]);
    expect(game.closed).toEqual([]);
  });

  it("when the person uses the PC meanwhile, tries again later without closing the account", async () => {
    const game = fakeGame({ start: { 1: "s", 2: "other" }, onSwitch: (_id, nth) => (nth === 1 ? "interrupted" : "clicked") });
    await new TeamRunner().run([team(1, 2)], game.deps);
    expect(game.switched).toEqual([[2, 1], [2, 1]]);
    expect(game.closed).toEqual([]);
    expect(game.launches).toEqual([]);
  });

  it("reopens an account that clicked Join but never arrived", async () => {
    const game = fakeGame({ start: { 1: "s", 2: "other" }, onSwitch: () => "lost" });
    await new TeamRunner().run([team(1, 2)], game.deps);
    expect(game.closed).toEqual([2]);
    expect(game.launches).toEqual([{ userIds: [2], jobId: "s", follow: null }]);
  });

  it("when the window cannot change server, reopens the account, following a friend on the second try", async () => {
    const game = fakeGame({
      free: ["s1"],
      onSwitch: () => "failed",
      land: (id, job, follow, nth) => (id === 3 && nth === 1 ? "other" : follow ? "s1" : job),
    });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect(game.launches[1]).toEqual({ userIds: [3], jobId: "s1", follow: 1 });
    expect(game.closed).toEqual([3]);
  });

  it("leaves a full server after two tries and takes everyone to another", async () => {
    const game = fakeGame({
      free: ["full", "s2"],
      land: (id, job) => (id === 3 && job !== "s2" ? null : job),
      onSwitch: (_id, nth) => (nth === 1 ? "lost" : "clicked"),
    });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    // One goes ahead to the new server; the others follow in their open windows.
    expect(game.launches[game.launches.length - 1]).toEqual({ userIds: [1], jobId: "s2", follow: null });
    expect(game.switched).toEqual([[3, 1], [2, 1], [3, 1]]);
    expect([1, 2, 3].map((id) => game.open.get(id))).toEqual(["s2", "s2", "s2"]);
    expect(game.asked[game.asked.length - 1]).toContain("full");
  });

  it("two teammates in a full server: moves the whole team to one with room instead of waiting for a seat", async () => {
    const game = fakeGame({
      free: ["roomy"],
      start: { 1: "full", 2: "full", 3: "other" },
      room: () => "unlisted",
      onSwitch: (_id, nth) => (nth === 1 ? "lost" : "clicked"),
    });
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect([1, 2, 3].map((id) => game.open.get(id))).toEqual(["roomy", "roomy", "roomy"]);
    // One try for the last seat, and no second one in the full server.
    expect(game.switched).toEqual([[3, 1], [2, 1], [3, 1]]);
    expect(game.launches).toEqual([{ userIds: [1], jobId: "roomy", follow: null }]);
    expect(game.now()).toBeLessThan(60_000);
  });

  it("does not even try a server without seats for the rest, but stays in one that has them", async () => {
    const start = { 1: "a", 2: "b", 3: "c" };
    const full = fakeGame({ free: ["roomy"], start, room: (_job, seats) => (seats > 1 ? "unlisted" : "room") });
    await new TeamRunner().run([team(1, 2, 3)], full.deps);
    expect(full.launches).toEqual([{ userIds: [1], jobId: "roomy", follow: null }]);
    expect(full.open.get(3)).toBe("roomy");
    const room = fakeGame({ start, room: (job) => (job === "b" ? "room" : "full") });
    await new TeamRunner().run([team(1, 2, 3)], room.deps);
    expect(room.launches).toEqual([]);
    expect(room.switched).toEqual([[1, 2], [3, 2]]);
  });

  it("with no server list, one account goes first and the others join it", async () => {
    const game = fakeGame({});
    await new TeamRunner().run([team(1, 2, 3)], game.deps);
    expect(game.launches).toEqual([
      { userIds: [1], jobId: "", follow: null },
      { userIds: [2, 3], jobId: "roblox-pick", follow: null },
    ]);
  });

  it("shows why an account did not open, waits, and tries again", async () => {
    const seen: (string | null)[] = [];
    const game = fakeGame({ free: ["s1"], failWith: (id, nth) => (id === 2 && nth === 1 ? "no ticket" : null) });
    const runner = new TeamRunner();
    runner.subscribe(() => seen.push(runner.getState().teams[0].error));
    await runner.run([team(1, 2)], game.deps);
    expect(seen).toContain("no ticket");
    expect(runner.getState().teams[0]).toMatchObject({ status: "together", error: null });
    expect(game.launches[1]).toMatchObject({ userIds: [2], jobId: "s1" });
  });

  it("one stuck team does not hold the others, and each team gets its own server", async () => {
    const game = fakeGame({
      free: ["a", "b", "c", "d", "e"],
      land: (id, job, _follow, nth) => (id === 1 && nth < 3 ? null : job),
    });
    const runner = new TeamRunner();
    await runner.run([team(1, 2), team(3, 4)], game.deps);
    expect(runner.getState().teams.map((t) => t.status)).toEqual(["together", "together"]);
    expect(game.launches[1].userIds).toEqual([3, 4]);
    expect(game.open.get(1)).not.toBe(game.open.get(3));
  });

  it("Stop ends the tries, empties the queue and closes nothing", async () => {
    const runner = new TeamRunner();
    const game = fakeGame({ free: ["s1"], land: () => null, onSleep: (now) => void (now > 10_000 && runner.stop(game.deps)) });
    await runner.run([team(1, 2, 3)], game.deps);
    expect(runner.getState()).toMatchObject({ running: false, teams: [{ status: "stopped" }] });
    expect(game.cancelled).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(game.closed).toEqual([]);
  });
});
