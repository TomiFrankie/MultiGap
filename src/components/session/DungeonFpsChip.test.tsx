import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";

vi.mock("../../store", async () => (await import("../../test-utils/renderWithStore")).storeModuleMock());

import { ANIME_PACK_DUNGEON_PLACE_ID, ANIME_PACK_PLACE_ID } from "../../animePack/teamRunner";
import { makeAccount, renderWithStore } from "../../test-utils/renderWithStore";
import { DungeonFpsChip } from "./DungeonFpsChip";

const open = (placeId: number | undefined, adopted = false) =>
  renderWithStore(<DungeonFpsChip userId={1} name="alpha" placeId={placeId} />, {
    accounts: [makeAccount({ UserID: 1, Fields: { Note: "x" } })],
    adoptedClients: new Set(adopted ? [1] : []),
  });

afterEach(cleanup);

it("shows the FPS of an account in the game or its dungeon and saves another choice", () => {
  const { store } = open(ANIME_PACK_DUNGEON_PLACE_ID);
  fireEvent.click(screen.getByRole("button", { name: "FPS of alpha in the dungeon: About 10 FPS" }));
  expect(screen.getByRole("menuitemradio", { name: "About 10 FPS" })).toBeChecked();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Full speed" }));
  expect(store.updateAccount).toHaveBeenCalledWith(expect.objectContaining({ UserID: 1, Fields: { Note: "x", DungeonFps: "full" } }));
  cleanup();
  open(ANIME_PACK_PLACE_ID);
  expect(screen.getByTestId("dungeon-fps-chip")).toHaveTextContent("10 FPS");
});

it("stays away in other games and for windows MultiGap did not open", () => {
  open(606849621);
  expect(screen.queryByTestId("dungeon-fps-chip")).toBeNull();
  cleanup();
  open(undefined);
  expect(screen.queryByTestId("dungeon-fps-chip")).toBeNull();
  cleanup();
  open(ANIME_PACK_PLACE_ID, true);
  expect(screen.queryByTestId("dungeon-fps-chip")).toBeNull();
});
