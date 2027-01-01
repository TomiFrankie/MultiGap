import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enJson from "../locales/en/common.json";

const en = enJson as Record<string, string>;

/** Nomes dos `{{placeholder}}` de uma frase, ordenados — é o que precisa sobreviver à tradução. */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]).sort();
}

describe("catálogo inglês", () => {
  it("não tem valor vazio nem sobra de espaço nas pontas", () => {
    expect(Object.keys(en).filter((k) => !en[k].trim() || en[k] !== en[k].trim())).toEqual([]);
  });

  /** UTF-8 lido como Windows-1252 vira "vocÃª": "Ã" ou "Â" seguidos desses caracteres. */
  it("não tem caractere quebrado por codificação errada", () => {
    expect(Object.keys(en).filter((k) => /Ã[-¿‚-›ŒœŠšŸ]|Â[ -¿]/.test(en[k]))).toEqual([]);
  });

  it("preserva os placeholders de cada chave", () => {
    const lost = Object.keys(en).filter((k) => placeholders(en[k]).some((name) => !placeholders(k).includes(name)));
    expect(lost).toEqual([]);
  });
});

/**
 * Atributo JSX entre aspas **não é string literal de JS**: `attr="a\\b"` entrega
 * ao componente as duas barras, e `attr="linha1\nlinha2"` entrega o `\n` como
 * dois caracteres visíveis. O estrago é triplo, porque essas strings são chaves
 * do catálogo:
 *
 * 1. a tela mostra `HKLM\\SOFTWARE\\...` ou um JSON de uma linha com `\n` cru;
 * 2. a chave pedida (escapada) não existe no catálogo — o `en` guarda a forma
 *    desescapada — então `t()` cai no `defaultValue` e a frase sai em inglês em
 *    **todos** os idiomas;
 * 3. a tradução correspondente vira chave morta que ninguém nunca vê.
 *
 * A forma certa é `attr={"a\\b"}`: dentro de `{}` é expressão JS e o escape é
 * processado uma vez. Este teste varre o frontend para que um quarto caso não
 * entre em silêncio.
 */
const SRC_ROOT = resolve(process.cwd(), "src");

/** Atributo JSX de valor literal, numa linha: `nome="..."` ou `nome='...'`. */
const JSX_LITERAL_ATTR = /(?:^|[\s{])([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)=("[^"\n]*"|'[^'\n]*')/g;

/**
 * Texto **filho** de JSX na mesma linha: `<span>C:\\caminho</span>`. Ali o escape
 * também sai cru na tela, e a varredura de atributos não o alcança.
 */
const JSX_TEXT_CHILD = />([^<>{}]*\\(?:\\|[nrt])[^<>{}]*)</g;

/** Escape que chega cru à tela: barra dupla, `\n`, `\t` ou `\r`. */
const RAW_ESCAPE = /\\\\|\\[nrt]/;

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsxFiles(full));
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out.sort();
}

function rawEscapesInJsxAttributes(): string[] {
  const found: string[] = [];
  for (const file of tsxFiles(SRC_ROOT)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      const where = `${relative(process.cwd(), file).replace(/\\/g, "/")}:${index + 1}`;
      for (const match of line.matchAll(JSX_LITERAL_ATTR)) {
        const literal = match[2].slice(1, -1);
        if (!RAW_ESCAPE.test(literal)) continue;
        found.push(`${where} ${match[1]}=${match[2]}`);
      }
      for (const match of line.matchAll(JSX_TEXT_CHILD)) {
        found.push(`${where} texto JSX: ${match[1].trim()}`);
      }
    });
  }
  return found;
}

describe("escape em atributo JSX", () => {
  it("nenhum atributo nem texto JSX carrega escape cru (`\\\\`, `\\n`, `\\t`, `\\r`)", () => {
    expect(rawEscapesInJsxAttributes()).toEqual([]);
  });

  it("a varredura realmente enxerga arquivos (protege contra regex morta)", () => {
    expect(tsxFiles(SRC_ROOT).length).toBeGreaterThan(50);
  });
});

/**
 * O recurso se chama **Auto Rejoin** na tela. Por dentro ele continua `botting`
 * — chave do `RAMSettings.ini`, comando Tauri, evento, nome de arquivo, de
 * módulo e de função — porque renomear isso apagaria a configuração de quem já
 * usa o app. Essa fronteira é fácil de furar sem querer: basta um rótulo novo
 * copiado de um bloco antigo.
 *
 * A varredura abaixo é o que impede o nome antigo de voltar à tela. Ela olha o
 * catálogo inteiro (todo texto de UI passa por ali) e, no fonte, as strings
 * literais e o texto JSX de arquivo que não é de teste — é onde mora um rótulo
 * que ainda não chegou ao catálogo. Comentário fica de fora de propósito: ali o
 * nome interno é o nome certo.
 */
const NOME_ANTIGO = /\bBotting\b/;

/** Arquivos de fonte que carregam texto de tela (teste e catálogo ficam fora). */
function uiSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "locales") continue;
      out.push(...uiSourceFiles(full));
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry) || /\.test\.(ts|tsx)$/.test(entry)) continue;
    out.push(full);
  }
  return out.sort();
}

/** String literal de JS/TS: é o que chega a `t()`, a um `label=` ou a um toast. */
const STRING_LITERAL = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`/g;

/** Texto filho de JSX na mesma linha: `label={<>Auto Rejoin<Badge/></>}`. */
const JSX_TEXT = />([^<>{}]*)</g;

function uiTextsWithOldName(): string[] {
  const found: string[] = [];
  for (const file of uiSourceFiles(SRC_ROOT)) {
    const where = relative(process.cwd(), file).replace(/\\/g, "/");
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        const candidates: string[] = [];
        for (const m of line.matchAll(STRING_LITERAL)) candidates.push(m[1] ?? m[2] ?? m[3] ?? "");
        for (const m of line.matchAll(JSX_TEXT)) candidates.push(m[1]);
        for (const text of candidates) {
          if (NOME_ANTIGO.test(text)) found.push(`${where}:${index + 1} ${JSON.stringify(text)}`);
        }
      });
  }
  return found;
}

describe("o nome na tela é Auto Rejoin", () => {
  it("nenhuma chave nem texto do catálogo diz o nome antigo", () => {
    const leaked = Object.keys(en)
      .filter((k) => /botting/i.test(k) || /botting/i.test(en[k]))
      .map((k) => `${JSON.stringify(k)} -> ${JSON.stringify(en[k])}`);
    expect(leaked).toEqual([]);
  });

  it("nenhuma string nem texto JSX do fonte diz o nome antigo", () => {
    expect(uiTextsWithOldName()).toEqual([]);
  });

  it("a varredura realmente enxerga texto de tela (protege contra regex morta)", () => {
    expect(uiSourceFiles(SRC_ROOT).length).toBeGreaterThan(50);
    // Este arquivo é de teste, então fica fora da própria varredura: dá para
    // citar o nome antigo aqui sem a varredura se autodenunciar.
    expect(NOME_ANTIGO.test("Start Botting Mode")).toBe(true);
    // Nome interno não é texto de tela: a varredura não pode reprovar por ele.
    expect(NOME_ANTIGO.test("BottingDraftPlaceId")).toBe(false);
    expect(NOME_ANTIGO.test("supportsBotting")).toBe(false);
  });
});
