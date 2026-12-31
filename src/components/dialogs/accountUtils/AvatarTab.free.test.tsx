import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../../../store", async () => (await import("../../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../../test-utils/tauriMocks")).tauriCoreMock());
// Build grátis: o guarda-roupa e o código de roupa são PRO desde 05/12/2026 (dono).
vi.mock("../../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { AvatarTab } from "./AvatarTab";
import { makeAccount, setStore } from "../../../test-utils/renderWithStore";
import { invokeMock, resetTauriMocks } from "../../../test-utils/tauriMocks";

const ACCOUNT = makeAccount({ UserID: 4242, Username: "alt-default" });

beforeEach(() => {
  resetTauriMocks();
  setStore({ accounts: [ACCOUNT], selectedAccounts: [ACCOUNT] });
});
afterEach(cleanup);

describe("Avatar tab in the free build", () => {
  it("has no wardrobe or outfit code section and no PRO badge", () => {
    render(<AvatarTab account={ACCOUNT} />);
    expect(screen.queryByRole("heading", { name: /^(Wardrobe|Outfit code)/ })).toBeNull();
    expect(screen.queryByTestId("pro-badge")).toBeNull();
  });

  it("never calls the wardrobe or outfit code commands", async () => {
    render(<AvatarTab account={ACCOUNT} />);
    expect(screen.queryByRole("button", { name: "Accessories" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check code" })).toBeNull();
    const avatarCommands = invokeMock.mock.calls.filter((c) => /^avatar_(worn|inventory|wear_item|restore_worn|code_)/.test(String(c[0])));
    expect(avatarCommands).toEqual([]);
  });
});
