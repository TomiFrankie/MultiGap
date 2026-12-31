import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());
vi.mock("@tauri-apps/api/event", async () => (await import("../../test-utils/tauriMocks")).tauriEventMock());
vi.mock("../../hooks/usePrompt", async () => (await import("../../test-utils/promptMocks")).promptModuleMock());
// The free build (13/11/2026): the JavaScript script editor stays a plain text box.
vi.mock("../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { ScriptsPage } from "./ScriptsPage";
import { setStore } from "../../test-utils/renderWithStore";
import { invokeMock, resetTauriMocks, setInvokeHandler } from "../../test-utils/tauriMocks";
import { resetPromptMocks } from "../../test-utils/promptMocks";
import type { ManagedScript } from "../../scripting/types";

const script: ManagedScript = {
  id: "s1",
  name: "Auto rejoin",
  description: "",
  language: "javascript",
  source: "ram.info('hi');",
  enabled: false,
  trusted: false,
  autoStart: false,
  permissions: {
    allowUi: false,
    allowSettings: false,
    allowModal: false,
    allowWindow: false,
    allowWebSocket: false,
    allowHttp: false,
    allowInvoke: false,
  },
  createdAtMs: 0,
  updatedAtMs: 0,
};

beforeEach(() => {
  resetTauriMocks();
  resetPromptMocks();
  setInvokeHandler((cmd) => {
    switch (cmd) {
      case "get_scripts":
        return [script];
      case "get_all_settings":
        return {};
      case "get_setting":
        return null;
      default:
        return undefined;
    }
  });
});

afterEach(cleanup);

describe("ScriptsPage in the free build: the JavaScript editor", () => {
  it("keeps the plain text box and has no code editor", async () => {
    setStore({});
    render(<ScriptsPage active onLeave={vi.fn()} />);
    const box = await screen.findByRole("textbox", { name: "Code" });
    expect(box.tagName).toBe("TEXTAREA");
    expect(box).toHaveValue("ram.info('hi');");
    expect(screen.queryByTestId("js-editor-workspace")).not.toBeInTheDocument();
    expect(screen.queryByTestId("js-code-editor")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Library" })).not.toBeInTheDocument();
  });

  it("still edits the script in the text box", async () => {
    setStore({});
    render(<ScriptsPage active onLeave={vi.fn()} />);
    const box = await screen.findByRole("textbox", { name: "Code" });
    await userEvent.type(box, "{Control>}a{/Control}ram.info(2);");
    expect(box).toHaveValue("ram.info(2);");
  });

  it("keeps the classic list with no PRO parts, never calling the workspace", async () => {
    setStore({});
    render(<ScriptsPage active onLeave={vi.fn()} />);
    expect(await screen.findByPlaceholderText("Search scripts")).toBeInTheDocument();
    for (const id of ["js-workspace-pro-hint", "js-editor-pro-hint", "pro-badge", "js-workspace"]) expect(screen.queryByTestId(id), id).toBeNull();
    expect(invokeMock.mock.calls.some(([cmd]) => String(cmd).startsWith("js_"))).toBe(false);
  });
});
