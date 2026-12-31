import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Build grátis.
vi.mock("../../upgrade/edition", () => ({ IS_PRO_BUILD: false }));

import { ResetSettingsDialog } from "./ResetSettingsDialog";

afterEach(cleanup);

describe("ResetSettingsDialog (free build)", () => {
  it("offers the reset with no PRO gate", () => {
    render(<ResetSettingsDialog open busy={false} onCancel={() => {}} onConfirm={() => {}} />);
    expect(screen.queryByText("PRO options")).toBeNull();
    expect(screen.getByRole("button", { name: "Reset to default" })).toBeEnabled();
  });
});
