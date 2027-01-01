import { describe, expect, it } from "vitest";
import { TONE_STYLES, toneFromMessage, type ToastTone } from "./toastTone";

describe("toneFromMessage", () => {
  it("reconhece falha", () => {
    expect(toneFromMessage("Something failed")).toBe("error");
    expect(toneFromMessage("Launch failed: access denied")).toBe("error");
    expect(toneFromMessage("Error: boom")).toBe("error");
  });

  it("reconhece sucesso", () => {
    expect(toneFromMessage("Accounts saved")).toBe("success");
    expect(toneFromMessage("Alias updated")).toBe("success");
    expect(toneFromMessage("Launched by MultiGap")).toBe("success");
  });

  it("reconhece aviso", () => {
    expect(toneFromMessage("Some warning here")).toBe("warn");
  });

  it("cai em info quando nada indica desfecho", () => {
    expect(toneFromMessage("Neutral message")).toBe("info");
    expect(toneFromMessage("Launching game...")).toBe("info");
    expect(toneFromMessage("")).toBe("info");
  });

  it("falha vence sucesso na mesma frase", () => {
    // "could not be ... saved, failed" has both markers: the error wins.
    expect(toneFromMessage("Settings saved, but the backup failed")).toBe("error");
    expect(toneFromMessage("Failed to save settings")).toBe("error");
  });

  /**
   * O login pelo navegador termina sem cookie quando o Roblox não entregou a
   * sessão — é falha, e a frase antiga ("No .ROBLOSECURITY cookie found after
   * login...") não tinha marcador nenhum, então o aviso de login quebrado saía
   * com a mesma cara de um "Iniciando o jogo...".
   */
  it("trata o login que não devolveu cookie como erro", () => {
    expect(
      toneFromMessage("Login failed: no .ROBLOSECURITY cookie found. Please try again.")
    ).toBe("error");
  });
});

/**
 * A paleta é uma só: o Console de launch (`ChooseGameScreen`) e o feedback de
 * ação (toast + rodapé) pintam o mesmo tom com a mesma cor. Enquanto o mapa
 * vivia dentro do Console, o toast não tinha cor nenhuma.
 */
describe("TONE_STYLES", () => {
  const TONES: ToastTone[] = ["info", "success", "warn", "error"];

  it("cobre os quatro tons com bolinha e texto", () => {
    for (const tone of TONES) {
      expect(TONE_STYLES[tone].dot).toBeTruthy();
      expect(TONE_STYLES[tone].text).toBeTruthy();
    }
  });

  it("mantém exatamente a paleta que o Console de launch já usava", () => {
    expect(TONE_STYLES.info).toEqual({ dot: "bg-[var(--panel-muted)]", text: "text-[var(--panel-fg)]" });
    expect(TONE_STYLES.success).toEqual({ dot: "bg-emerald-500", text: "text-emerald-400" });
    expect(TONE_STYLES.warn).toEqual({ dot: "bg-amber-500", text: "text-amber-400" });
    expect(TONE_STYLES.error).toEqual({ dot: "bg-red-500", text: "text-red-400" });
  });

  it("não deixa dois tons com a mesma cor", () => {
    expect(new Set(TONES.map((tone) => TONE_STYLES[tone].dot)).size).toBe(TONES.length);
    expect(new Set(TONES.map((tone) => TONE_STYLES[tone].text)).size).toBe(TONES.length);
  });
});
