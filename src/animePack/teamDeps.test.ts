import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", async () => (await import("../test-utils/tauriMocks")).tauriCoreMock());

import { invokeMock, resetTauriMocks, setInvokeHandler } from "../test-utils/tauriMocks";
import { tauriTeamDeps as deps } from "./teamDeps";

const server = (id: string, playing: number) => ({ id, playing, maxPlayers: 5 });

function listIs(servers: unknown[] | "refused") {
  setInvokeHandler((cmd) => {
    if (cmd !== "list_servers_ranked") return undefined;
    if (servers === "refused") throw "429";
    return servers;
  });
}

describe("tauriTeamDeps, servers", () => {
  let now = 1_000_000;

  beforeEach(() => {
    resetTauriMocks();
    now += 60_000; // the list of the test before is too old
    vi.spyOn(Date, "now").mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());

  it("takes a server with a seat to spare, and an exact fit only when there is no other", async () => {
    listIs([server("spare", 1), server("exact", 2), server("small", 3)]);
    expect(await deps.findServer(3, new Set())).toBe("spare");
    expect(await deps.findServer(3, new Set(["spare"]))).toBe("exact");
    expect(await deps.findServer(3, new Set(["spare", "exact"]))).toBeNull();
  });

  it("tells whether a server has room, and reads the list again only when it is old", async () => {
    listIs([server("a", 3)]);
    expect(await deps.room("a", 2)).toBe("room");
    expect(await deps.room("a", 3)).toBe("full");
    expect(await deps.room("b", 1)).toBe("unlisted");
    expect(invokeMock).toHaveBeenCalledTimes(1);
    now += 10_000;
    await deps.room("a", 1);
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it("knows nothing from an empty list", async () => {
    listIs([]);
    expect(await deps.room("a", 1)).toBe("unknown");
  });

  it("asks again right after an error", async () => {
    listIs("refused");
    await expect(deps.room("a", 1)).rejects.toBe("429");
    listIs([server("a", 1)]);
    expect(await deps.room("a", 1)).toBe("room");
  });
});
