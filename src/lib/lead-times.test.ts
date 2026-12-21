import { describe, expect, it } from "vitest";
import {
  leadTimeFor,
  leadTimesFromConfig,
  leadTimesToRows,
  parseDays,
  parseLeadTimePaste,
  validateLeadTimes,
} from "./lead-times";
import { parseTrtPaste } from "./fee-lists";

const row = (locality: string, value: string, cepFrom = "", cepTo = "") => ({
  locality,
  cepFrom,
  cepTo,
  value,
});

describe("prazos de entrega da tabela", () => {
  it("lê os dias úteis em formatos comuns", () => {
    expect(parseDays("3")).toBe(3);
    expect(parseDays("3 dias")).toBe(3);
    expect(parseDays("D+2")).toBe(2);
    expect(parseDays("4 dias úteis")).toBe(4);
    expect(parseDays("5,0")).toBe(5);
    expect(parseDays("")).toBeNull();
    expect(parseDays("2,5")).toBeNull();
    expect(parseDays("120")).toBeNull();
  });

  it("valida localidade, UF e faixa de CEP, e recusa prazos conflitantes", () => {
    const ok = validateLeadTimes([
      row("Vitória/ES", "1"),
      row("ES", "3"),
      row("", "2", "29100-000", "29199-999"),
      row("", "", "", ""),
    ]);
    expect(ok.errors).toEqual([]);
    expect(ok.entries).toEqual([
      { locality: "Vitória/ES", cep_from: "", cep_to: "", days: 1 },
      { locality: "ES", cep_from: "", cep_to: "", days: 3 },
      { locality: "", cep_from: "29100000", cep_to: "29199999", days: 2 },
    ]);
    expect(validateLeadTimes([row("Serra", "")]).errors[0]).toMatch(/prazo inválido/);
    expect(validateLeadTimes([row("Serra", "2"), row("serra", "3")]).errors[0]).toMatch(
      /prazos diferentes/,
    );
    expect(
      validateLeadTimes([
        row("", "2", "29100000", "29199999"),
        row("", "3", "29150000", "29150000"),
      ]).errors[0],
    ).toMatch(/sobrepõem/);
  });

  it("escolhe cidade, depois CEP, depois a UF inteira", () => {
    const { entries } = validateLeadTimes([
      row("ES", "4"),
      row("", "2", "29100000", "29199999"),
      row("Vitória/ES", "1"),
    ]);
    expect(leadTimeFor(entries, { city: "VITORIA", state: "ES", cep: "29100100" })?.days).toBe(1);
    expect(leadTimeFor(entries, { city: "Vila Velha", state: "ES", cep: "29101000" })?.days).toBe(
      2,
    );
    expect(leadTimeFor(entries, { city: "Linhares", state: "ES", cep: "29900000" })).toEqual({
      days: 4,
      detail: "UF ES",
    });
    expect(leadTimeFor(entries, { city: "Niterói", state: "RJ", cep: null })).toBeNull();
  });

  it("importa do Excel tudo ou nada", () => {
    const ok = parseLeadTimePaste("LOCALIDADE\tPRAZO\nSerra/ES\t1\nBA\tD+4");
    expect(ok.error).toBeUndefined();
    expect(ok.rows).toEqual([row("Serra/ES", "1"), row("BA", "D+4")]);
    expect(parseLeadTimePaste("Serra/ES\t1\nCariacica/ES\tx").error).toMatch(/Linha 2/);
  });

  it("lê e devolve a lista gravada na versão", () => {
    const list = leadTimesFromConfig({
      prazo_list: [{ locality: "ES", cep_from: "", cep_to: "", days: 3 }, { locality: "x" }],
    });
    expect(list).toEqual([{ locality: "ES", cep_from: "", cep_to: "", days: 3 }]);
    expect(leadTimesToRows(list)).toEqual([row("ES", "3")]);
    expect(leadTimesFromConfig(null)).toEqual([]);
  });

  it("a importação TRT continua igual depois da extração do parser", () => {
    expect(parseTrtPaste("Serra/ES\t10\n29100000\t29199999\t").rows).toEqual([
      row("Serra/ES", "10"),
      row("", "", "29100000", "29199999"),
    ]);
  });
});
