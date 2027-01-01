/**
 * B15 contract: the i18n bootstrap (`src/i18n/index.ts`) and the translation
 * helpers (`src/i18n/text.ts`) as every screen uses them
 * (docs/gpl-rewrite/specs/B15-app-shell.md §2). The English text is the key;
 * the catalog value wins when it exists, the key itself is the fallback.
 */
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Fragment } from "react";

import i18n from "../index";
import { tr, trNode, useTr } from "../text";
import enCommon from "../../locales/en/common.json";

afterEach(cleanup);

describe("i18n bootstrap", () => {

  it("starts in English and is initialised on import", () => {
    expect(i18n.isInitialized).toBe(true);
    expect(i18n.language).toBe("en");
  });

  it("uses the English catalog value, not the key, when they differ", () => {
    const key = "Walkthrough step {{current}} of {{total}}";
    const expected = (enCommon as Record<string, string>)[key]
      .replace("{{current}}", "2")
      .replace("{{total}}", "5");
    expect(tr(key, { current: 2, total: 5 })).toBe(expected);
  });
});

describe("tr()", () => {
  it("returns the key itself when no catalog has it", () => {
    expect(tr("A sentence no catalog will ever have 7f3a")).toBe("A sentence no catalog will ever have 7f3a");
  });

  it("interpolates into the fallback text", () => {
    expect(tr("Nobody translated {{name}} yet 7f3a", { name: "Ann" })).toBe("Nobody translated Ann yet 7f3a");
  });

  it("does not HTML-escape interpolated values", () => {
    expect(tr("Raw {{value}} 7f3a", { value: "<b>&" })).toBe("Raw <b>& 7f3a");
  });

  it("treats '.' and ':' as plain characters of the key (no nesting, no namespaces)", async () => {
    expect(tr("Group ID:")).toBe((enCommon as Record<string, string>)["Group ID:"]);
    expect(tr("Loading...")).toBe((enCommon as Record<string, string>)["Loading..."]);
    expect(tr("a.b: c 7f3a")).toBe("a.b: c 7f3a");
  });
});

describe("useTr()", () => {
  function Probe({ text, count }: { text: string; count?: number }) {
    const t = useTr();
    return <span data-testid="probe">{t(text, count === undefined ? undefined : { count })}</span>;
  }

  it("translates like tr()", async () => {
    render(<Probe text="Loading..." />);
    expect(screen.getByTestId("probe")).toHaveTextContent((enCommon as Record<string, string>)["Loading..."]);
  });

  it("falls back to the key with interpolation", () => {
    render(<Probe text="{{count}} things nobody translated 7f3a" count={4} />);
    expect(screen.getByTestId("probe")).toHaveTextContent("4 things nobody translated 7f3a");
  });
});

describe("trNode()", () => {
  const upper = (text: string) => text.toUpperCase();

  it("translates a bare string", () => {
    expect(trNode("hello", upper)).toBe("HELLO");
  });

  it("passes null, undefined, booleans and numbers through untouched", () => {
    expect(trNode(null, upper)).toBeNull();
    expect(trNode(undefined, upper)).toBeUndefined();
    expect(trNode(true, upper)).toBe(true);
    expect(trNode(false, upper)).toBe(false);
    expect(trNode(42, upper)).toBe(42);
  });

  it("translates the string children of an element and of nested elements", () => {
    const node = trNode(
      <span>
        enable <b>web</b> server
      </span>,
      upper
    );
    render(<div data-testid="host">{node}</div>);
    const host = screen.getByTestId("host");
    expect(host).toHaveTextContent("ENABLE WEB SERVER");
    expect(host.querySelector("b")).toHaveTextContent("WEB");
  });

  it("translates inside a fragment and keeps non-string children", () => {
    const node = trNode(
      <Fragment>
        label <i data-testid="badge">x</i>
      </Fragment>,
      upper
    );
    render(<div data-testid="host">{node}</div>);
    expect(screen.getByTestId("host")).toHaveTextContent("LABEL X");
    expect(screen.getByTestId("badge")).toBeInTheDocument();
  });

  it("translates each item of an array", () => {
    const node = trNode(["one", <em key="e">two</em>, 3], upper);
    render(<div data-testid="host">{node}</div>);
    expect(screen.getByTestId("host")).toHaveTextContent("ONETWO3");
  });

  it("returns an element without children unchanged", () => {
    const element = <hr />;
    expect(trNode(element, upper)).toBe(element);
  });
});
