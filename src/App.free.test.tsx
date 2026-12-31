import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("./store", async () => (await import("./test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("./test-utils/tauriMocks")).tauriCoreMock());
vi.mock("@tauri-apps/api/event", async () => (await import("./test-utils/tauriMocks")).tauriEventMock());
vi.mock("@tauri-apps/api/window", async () => (await import("./test-utils/tauriMocks")).tauriWindowMock());
vi.mock("@tauri-apps/api/webview", async () => (await import("./test-utils/tauriMocks")).tauriWebviewMock());
vi.mock("@tauri-apps/plugin-autostart", () => ({
  enable: vi.fn(async () => {}),
  disable: vi.fn(async () => {}),
}));
// A build grátis.
vi.mock("./upgrade/edition", () => ({ IS_PRO_BUILD: false }));
// O exe instalado também é o grátis (o portão, a linha da licença e a edição seguem este).
vi.mock("./upgrade/compiledEdition", () => ({ PRO_COMPILED: false }));

import App from "./App";
import { makeAccount, setStore } from "./test-utils/renderWithStore";
import { invokeMock, resetTauriMocks, setInvokeHandler } from "./test-utils/tauriMocks";

const A = makeAccount({ UserID: 1, Username: "ann" });

beforeEach(() => {
  resetTauriMocks();
  localStorage.clear();
  setInvokeHandler((cmd) => {
    switch (cmd) {
      case "get_all_settings":
        return {};
      case "get_setting":
        return "";
      case "versions_list_installed":
        return [];
      default:
        return undefined;
    }
  });
});
afterEach(cleanup);

describe("App in the free build — removed pages", () => {
  it("has no PRO page, Plans or Discord button, and never asks the backend for news", async () => {
    setStore({ accounts: [A] });
    render(<App />);
    await screen.findByTestId("titlebar-github");
    for (const page of ["groups", "remote", "discord", "live", "plans"]) {
      expect(document.querySelector(`[data-nav="${page}"]`), page).toBeNull();
    }
    expect(screen.queryByTestId("titlebar-upgrade-pro")).toBeNull();
    expect(screen.queryByRole("button", { name: "Discord" })).toBeNull();
    expect(screen.queryByTestId("pro-badge")).toBeNull();
    const commands = invokeMock.mock.calls.map((call) => call[0]);
    for (const command of ["get_announcements", "get_key_notices", "groups_popular", "get_groups_join_state"]) {
      expect(commands).not.toContain(command);
    }
  });
});

// Grátis desde 03/12/2026 (dono): a página Avatars abre na build grátis, sem trava nem selo.
describe("App in the free build — Avatars", () => {
  it("opens the Avatars page itself, not the locked page", async () => {
    setStore({ accounts: [A], activePage: "avatars" });
    render(<App />);
    const heading = await screen.findByRole("heading", { level: 1, name: "Avatars" });
    expect(screen.queryByTestId("pro-locked-avatars")).toBeNull();
    const header = heading.closest("header") as HTMLElement;
    expect(within(header).queryByTestId("pro-badge")).toBeNull();
    const item = document.querySelector('[data-nav="avatars"]') as HTMLElement;
    expect(within(item).queryByTestId("pro-badge")).toBeNull();
  });
});

describe("App in the free build — PRO key expiry", () => {
  it("never shows the renewal notice or the expiry screen, whatever the stored key says", async () => {
    const now = Math.floor(Date.now() / 1000);
    setInvokeHandler((cmd) => {
      switch (cmd) {
        case "get_all_settings":
          return {};
        case "get_setting":
          return "";
        case "versions_list_installed":
          return [];
        case "license_status":
          // Um passe acabado guardado (o free também ativa keys, para o upgrade).
          return {
            proBuild: false,
            state: "expired",
            reason: null,
            plan: "week",
            licenseExpiresAt: now - 3600,
            passExpiresAt: now + 86_400,
            checkedAt: now - 86_400,
            refreshDue: true,
          };
        default:
          return undefined;
      }
    });
    setStore({ accounts: [A] });
    render(<App />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("license-expiry-dialog")).toBeNull();
    expect(screen.queryByTestId("license-renewal-notice")).toBeNull();
    const commands = invokeMock.mock.calls.map((call) => call[0]);
    for (const command of ["license_refresh", "license_downgrade_to_free", "license_open_renew_page"]) {
      expect(commands).not.toContain(command);
    }
  });
});

describe("App in the free build — batch actions", () => {
  it("never mounts the bulk password/email dialog, but shows the Check accounts results (free since 03/12/2026)", async () => {
    // Mesmo que algo marcasse a troca em massa como aberta, a build grátis não a
    // tem. O resultado do "Check accounts" em lote é grátis e aparece.
    setStore({
      accounts: [A],
      selectedIds: new Set([1]),
      selectedAccounts: [A],
      bulkCredentialsOpen: true,
      accountCheckReport: { results: [{ userId: 1, outcome: "ok" }], at: 1 },
    });
    render(<App />);
    await screen.findByRole("button", { name: /^Actions/ });
    expect(screen.queryByTestId("bulk-credentials-dialog")).toBeNull();
    expect(await screen.findByTestId("account-check-results-dialog")).toBeInTheDocument();
    const commands = invokeMock.mock.calls.map((call) => call[0]);
    for (const command of ["get_follow_user_state", "begin_bulk_credentials"]) {
      expect(commands).not.toContain(command);
    }
  });
});
