import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());

import { AnimePackPage } from "./AnimePackPage";
import { animePackRunner } from "../../animePack/teamDeps";
import { setStore } from "../../test-utils/renderWithStore";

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

  it("cannot start with Multi Roblox off", () => {
    open("false");
    expect(screen.getByRole("button", { name: "Join together" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Multi Roblox is off");
  });
});
