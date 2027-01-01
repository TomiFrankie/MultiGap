import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());

import { AnimePackPage } from "./AnimePackPage";
import { animePackRunner } from "../../animePack/teamDeps";
import { setStore } from "../../test-utils/renderWithStore";
import { setInvokeHandler } from "../../test-utils/tauriMocks";

const account = (UserID: number, Group: string, Valid = true) => ({ UserID, Username: `user${UserID}`, Alias: "", Group, Valid, HasCookie: true });
const open = (multi = "true") => {
  setStore({
    accounts: [account(1, "A"), account(2, "A"), account(3, "A"), account(4, "A"), account(5, "B"), account(6, "B", false)],
    settings: { General: { EnableMultiRbx: multi } },
  } as never);
  render(<AnimePackPage active onLeave={() => {}} />);
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AnimePackPage", () => {
  it("one click starts every team, leaving out accounts that need a sign-in", () => {
    const run = vi.spyOn(animePackRunner, "run").mockResolvedValue();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Join together" }));
    expect(run.mock.calls[0][0].map((team) => team.userIds)).toEqual([[1, 2, 3], [4], [5]]);
    expect(screen.getByText("Left out until you sign in again: user6")).toBeInTheDocument();
  });

  it("the dungeon button runs the same teams with the dungeon as the goal", () => {
    const run = vi.spyOn(animePackRunner, "run").mockResolvedValue();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Enter dungeon" }));
    expect(run.mock.calls[0][0].map((team) => team.userIds)).toEqual([[1, 2, 3], [4], [5]]);
    expect(run.mock.calls[0][2]).toBe("dungeon");
  });

  it("a group that is turned off stays out, also after reopening", () => {
    const run = vi.spyOn(animePackRunner, "run").mockResolvedValue();
    open();
    fireEvent.click(screen.getByRole("switch", { name: "A" }));
    cleanup();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Join together" }));
    expect(run.mock.calls[0][0].map((team) => team.userIds)).toEqual([[5]]);
  });

  it("each account has its own FPS in the dungeon, 10 unless changed", () => {
    const updateAccount = vi.fn().mockResolvedValue(undefined);
    setStore({
      accounts: [{ ...account(1, "A"), Fields: { Note: "x" } }, { ...account(2, "A"), Fields: { DungeonFps: "20", Note: "y" } }],
      settings: { General: { EnableMultiRbx: "true" } },
      updateAccount,
    } as never);
    render(<AnimePackPage active onLeave={() => {}} />);
    const first = screen.getByRole("combobox", { name: "FPS of user1 in the dungeon" });
    const second = screen.getByRole("combobox", { name: "FPS of user2 in the dungeon" });
    expect(first).toHaveValue("10");
    expect(second).toHaveValue("20");
    fireEvent.change(first, { target: { value: "full" } });
    expect(updateAccount.mock.calls[0][0]).toMatchObject({ UserID: 1, Fields: { DungeonFps: "full", Note: "x" } });
    fireEvent.change(second, { target: { value: "10" } });
    expect(updateAccount.mock.calls[1][0].Fields).toEqual({ Note: "y" });
  });

  it("cannot start with Multi Roblox off", () => {
    open("false");
    expect(screen.getByRole("button", { name: "Join together" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Multi Roblox is off");
  });

  it("without Python, the person can point at python.exe", async () => {
    const answers: unknown[] = ["pythonNotWorking", "3.12"];
    setInvokeHandler((command) => {
      if (command !== "choose_python") return undefined;
      const answer = answers.shift();
      if (answer === "pythonNotWorking") throw answer;
      return answer;
    });
    const team = { id: "A-0", key: "A", userIds: [1, 2, 3] };
    const state = { running: false, teams: [{ team, status: "dungeonFailed", attempt: 1, joined: [], error: "pythonMissing" }] };
    vi.spyOn(animePackRunner, "getState").mockReturnValue(state as never);
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("did not find Python 3.8");
    fireEvent.click(screen.getByRole("button", { name: "Choose python.exe" }));
    expect(await screen.findByText(/not a working Python/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose python.exe" }));
    expect(await screen.findByText("Python 3.12 is ready. Press Enter dungeon again.")).toBeInTheDocument();
  });
});
