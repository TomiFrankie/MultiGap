import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());
vi.mock("@tauri-apps/api/event", async () => (await import("../../test-utils/tauriMocks")).tauriEventMock());
vi.mock("../../hooks/usePrompt", async () => (await import("../../test-utils/promptMocks")).promptModuleMock());
// Build grátis: o histórico inteiro e o detalhe de cada conta são PRO.
vi.mock("../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { SessionHistorySection } from "./SessionHistorySection";
import { makeAccount, renderWithStore } from "../../test-utils/renderWithStore";
import { promptAnswers, resetPromptMocks } from "../../test-utils/promptMocks";
import { invokeMock, resetTauriMocks, setInvokeHandler } from "../../test-utils/tauriMocks";
import type { GameSession } from "../../types";

const NOW = Date.now();

/** O que o backend manda para a grátis: só a última, em resumo. */
const LAST: GameSession = {
  id: "606849621-1",
  placeId: 606849621,
  startedAt: NOW - 3_600_000,
  endedAt: NOW - 600_000,
  ongoing: false,
  accountCount: 4,
  durationMs: 50 * 60_000,
  playMs: 0,
  playingAccounts: 0,
  drops: 0,
  rejoins: 0,
  end: "unknown",
  accounts: [],
};

beforeEach(() => {
  resetTauriMocks();
  resetPromptMocks();
  setInvokeHandler((cmd) => {
    if (cmd === "get_game_sessions") return { sessions: [LAST], total: 9, full: false, asOf: NOW };
    if (cmd === "delete_game_session") return 3;
    if (cmd === "clear_session_history") return 30;
    return undefined;
  });
});
afterEach(cleanup);

describe("Session history in the free build", () => {
  it("shows only the last session in summary, without expanding, and no PRO lock", async () => {
    renderWithStore(<SessionHistorySection />, { accounts: [makeAccount({ UserID: 10 })] });
    const row = await screen.findByTestId("session-history-row-606849621-1");
    expect(within(row).getByText("50m")).toBeInTheDocument();
    expect(within(row).getByText("4 accounts")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { expanded: false })).toBeNull();
    expect(screen.getByText("Your last game session")).toBeInTheDocument();
    expect(screen.queryByTestId("game-session-details")).toBeNull();

    expect(screen.queryByTestId("session-history-locked")).toBeNull();
    expect(screen.queryByTestId("session-history-preview")).toBeNull();
    expect(screen.queryByTestId("pro-badge")).toBeNull();
  });

  it("still deletes the record it shows and asks before clearing every saved one", async () => {
    renderWithStore(<SessionHistorySection />, { accounts: [makeAccount({ UserID: 10 })] });
    const row = await screen.findByTestId("session-history-row-606849621-1");
    await userEvent.click(within(row).getByRole("button", { name: "Delete this session" }));
    expect(invokeMock).toHaveBeenCalledWith("delete_game_session", { id: "606849621-1" });
    // Só a que ela pediu: nada de apagar o resto do histórico.
    expect(invokeMock.mock.calls.some((c) => c[0] === "clear_session_history")).toBe(false);
  });

  it("clears the history too (free build), after confirming", async () => {
    promptAnswers.confirm = true;
    const { confirmMock } = await import("../../test-utils/promptMocks");
    renderWithStore(<SessionHistorySection />, { accounts: [makeAccount({ UserID: 10 })] });
    await screen.findByTestId("session-history-row-606849621-1");
    await userEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(confirmMock).toHaveBeenCalledWith("Clear the whole session history?", true, expect.anything());
    await waitFor(() => expect(invokeMock.mock.calls.some((c) => c[0] === "clear_session_history")).toBe(true));
  });

  it("offers Clear history for the hidden older sessions when the last one is in game", async () => {
    const live: GameSession = { ...LAST, ongoing: true, endedAt: null, end: "ongoing" };
    setInvokeHandler((cmd) =>
      cmd === "get_game_sessions" ? { sessions: [live], total: 5, full: false, asOf: NOW } : undefined
    );
    renderWithStore(<SessionHistorySection />, { accounts: [makeAccount({ UserID: 10 })] });
    await screen.findByTestId("session-history-row-606849621-1");
    expect(screen.getByRole("button", { name: "Clear history" })).toBeEnabled();
  });
});
