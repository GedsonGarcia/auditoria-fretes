import { describe, expect, it } from "vitest";
import { HELP, helpFor, helpKey } from "./field-help";

describe("ajuda dos campos", () => {
  it("todas as chaves já estão normalizadas", () => {
    for (const key of Object.keys(HELP)) {
      const [scope, label] = key.includes(":") ? key.split(/:(.+)/) : ["", key];
      expect(helpKey(label!), key).toBe(label);
      expect(scope, key).toMatch(/^[a-z]*$/);
    }
  });

  it("acha o texto ignorando maiúsculas, acentos e asterisco", () => {
    expect(helpFor("FRETE MÍNIMO")).toMatch(/Menor frete/);
    expect(helpFor("Vigência inicial *")).toMatch(/Primeiro dia/);
    expect(helpFor("Campo sem ajuda")).toBe("");
  });

  it("o escopo da tela vale antes do texto geral", () => {
    expect(helpFor("Status", "alerts")).toMatch(/Pendente/);
    expect(helpFor("Status")).toBe("Situação atual do registro.");
  });
});
