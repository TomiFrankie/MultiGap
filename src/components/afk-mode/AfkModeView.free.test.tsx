import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());
vi.mock("@tauri-apps/api/event", async () => (await import("../../test-utils/tauriMocks")).tauriEventMock());
vi.mock("../../hooks/usePrompt", async () => (await import("../../test-utils/promptMocks")).promptModuleMock());
// A build grátis: sem a aba Recordings.
vi.mock("../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { AfkModeView } from "./AfkModeView";
import { parseAfkMode } from "./clicks/useClicksController";
import { defaultSettings, makeAccount, setStore, storeRef } from "../../test-utils/renderWithStore";
import { invokeMock, resetTauriMocks, setInvokeHandler } from "../../test-utils/tauriMocks";

beforeEach(() => {
  resetTauriMocks();
  setInvokeHandler((cmd) => (cmd === "get_all_settings" ? {} : undefined));
  const settings = defaultSettings();
  // Um modo "recording" guardado pela build PRO não pode derrubar a grátis.
  settings.Afk = { ...(settings.Afk ?? {}), Mode: "recording" };
  setStore({ accounts: [makeAccount({ UserID: 1, Username: "ann" })], settings, afkKeys: ["Space"] });
});

afterEach(cleanup);

describe("AFK Mode in the free build", () => {
  it("has no Recordings tab and never asks the backend for recordings", () => {
    render(<AfkModeView variant="page" />);
    expect(screen.queryByRole("tab", { name: /Recordings/ })).toBeNull();
    expect(screen.queryByTestId("pro-badge")).toBeNull();
    const asked = invokeMock.mock.calls.map((c) => c[0]);
    expect(asked).not.toContain("get_recordings");
    expect(asked).not.toContain("get_recording_playback");
  });

  it("offers only a key press and a click, with a stored recording mode read as a key press", () => {
    render(<AfkModeView variant="page" />);
    const group = screen.getByRole("radiogroup", { name: "What to send" });
    expect(within(group).getAllByRole("radio")).toHaveLength(2);
    expect(within(group).getByRole("radio", { name: /Key press/ })).toHaveAttribute("aria-checked", "true");
    expect(within(group).queryByRole("radio", { name: /recording/i })).toBeNull();
    expect(storeRef.current.updateSetting).not.toHaveBeenCalledWith("Afk", "Mode", "recording");
  });

  it("reads a stored recording mode as a key press", () => {
    expect(parseAfkMode("recording")).toBe("key");
    expect(parseAfkMode("click")).toBe("click");
  });
});
