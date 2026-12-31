import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());
vi.mock("@tauri-apps/api/core", async () => (await import("../../test-utils/tauriMocks")).tauriCoreMock());
vi.mock("../../hooks/usePrompt", async () => (await import("../../test-utils/promptMocks")).promptModuleMock());
// A build grátis: sem degradê nem imagem de fundo, e nunca lê nem grava o que ficou salvo.
vi.mock("../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { ThemePage } from "./ThemePage";
import { setStore } from "../../test-utils/renderWithStore";
import { invokeMock, resetTauriMocks, setInvokeMap } from "../../test-utils/tauriMocks";

beforeEach(() => {
  resetTauriMocks();
  setInvokeMap({ get_theme_presets: [] });
});
afterEach(cleanup);

describe("Theme page › Background gradient in the free build", () => {
  it("never reads, writes or paints the saved gradient", async () => {
    setStore({ theme: null });
    render(<ThemePage active onLeave={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const commands = invokeMock.mock.calls.map((c) => c[0]);
    expect(commands).not.toContain("get_custom_gradient");
    expect(commands).not.toContain("set_custom_gradient");
    // Imagem de fundo (onda 8 do lote RAM+): a grátis nunca lê, escolhe nem pinta.
    expect(commands).not.toContain("get_background_image");
    expect(commands).not.toContain("pick_background_image");
    expect(commands).not.toContain("clear_background_image");
    expect(document.documentElement.dataset.bgImage).toBeUndefined();
    expect(document.documentElement.dataset.customGradient).toBeUndefined();
    for (const name of ["Background gradient", "Background image"]) expect(screen.queryByRole("heading", { name })).toBeNull();
  });
});
