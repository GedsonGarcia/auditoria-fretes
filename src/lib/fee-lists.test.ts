import { describe, expect, it } from "vitest";
import { versionSchema } from "./audit-schemas";
import {
  cnpjProblem,
  feeListsFromConfig,
  matchTda,
  matchTde,
  matchTrt,
  parseTrtPaste,
  validateTrt,
  normalizeCep,
  parseMoneyBr,
  parseTdaPaste,
  parseTdePaste,
  tdaToRows,
  tdeDocument,
  tdeToRows,
  trtToRows,
  validCnpj,
  validateTda,
  validateTde,
} from "./fee-lists";

const CNPJ = "11222333000181";

describe("CEP, valor e CNPJ", () => {
  it("normaliza CEP com máscara e zeros perdidos pelo Excel", () => {
    expect(normalizeCep("01310-100")).toBe("01310100");
    expect(normalizeCep("1310100")).toBe("01310100");
    expect(normalizeCep("1310100.0")).toBe("01310100");
    expect(normalizeCep("123")).toBeNull();
    expect(normalizeCep("")).toBeNull();
  });

  it("lê valores no formato brasileiro", () => {
    expect(parseMoneyBr("R$ 1.234,56")).toBe(1234.56);
    expect(parseMoneyBr("12,5")).toBe(12.5);
    expect(parseMoneyBr("12.5")).toBe(12.5);
    expect(parseMoneyBr("abc")).toBeNull();
    expect(parseMoneyBr("-3")).toBeNull();
  });

  it("confere os dígitos do CNPJ", () => {
    expect(validCnpj("11.222.333/0001-81")).toBe(true);
    expect(validCnpj("11222333000182")).toBe(false);
    expect(validCnpj("00000000000000")).toBe(false);
  });
});

describe("Lista TDA", () => {
  it("importa 2 colunas (localidade | valor) com cabeçalho", () => {
    const r = parseTdaPaste("LOCALIDADE\tVALOR\nCariacica/ES\t12,50\nSerra\t10");
    expect(r.error).toBeUndefined();
    expect(r.rows).toEqual([
      { locality: "Cariacica/ES", cepFrom: "", cepTo: "", value: "12,50" },
      { locality: "Serra", cepFrom: "", cepTo: "", value: "10" },
    ]);
  });

  it("importa 3 colunas (CEP inicial | CEP final | valor) sem cabeçalho", () => {
    const r = parseTdaPaste("29100-000\t29149-999\t9,00\n29150000\t29150000\t4");
    expect(r.rows).toHaveLength(2);
    expect(validateTda(r.rows).entries[0]).toEqual({
      locality: "",
      cep_from: "29100000",
      cep_to: "29149999",
      value: 9,
    });
  });

  it("tudo ou nada: uma linha inválida não importa nenhuma", () => {
    const r = parseTdaPaste("Cariacica\t12\nSerra\tabc");
    expect(r.rows).toEqual([]);
    expect(r.error).toContain("Linha 2: valor inválido.");
    expect(r.error).toContain("Formato esperado");
  });

  it("recusa colunas em número diferente", () => {
    expect(parseTdaPaste("Cariacica\t12\n29100000\t29149999\t9").error).toContain("2 ou 3 colunas");
  });

  it("aponta faixas de CEP sobrepostas com valores diferentes", () => {
    const { errors } = validateTda([
      { locality: "", cepFrom: "29100000", cepTo: "29149999", value: "9" },
      { locality: "", cepFrom: "29140000", cepTo: "29160000", value: "5" },
    ]);
    expect(errors[0]).toContain("se sobrepõem com valores diferentes");
  });

  it("aceita faixas sobrepostas com o mesmo valor e aponta CEP inicial maior que o final", () => {
    expect(
      validateTda([
        { locality: "", cepFrom: "29100000", cepTo: "29149999", value: "9" },
        { locality: "", cepFrom: "29140000", cepTo: "29160000", value: "9,00" },
      ]).errors,
    ).toEqual([]);
    expect(
      validateTda([{ locality: "", cepFrom: "29160000", cepTo: "29100000", value: "9" }]).errors[0],
    ).toContain("CEP inicial é maior");
  });

  it("aponta a mesma localidade com valores diferentes e ignora linhas vazias", () => {
    const { errors, entries } = validateTda([
      { locality: "Serra/ES", cepFrom: "", cepTo: "", value: "10" },
      { locality: "", cepFrom: "", cepTo: "", value: "" },
      { locality: "SERRA - ES", cepFrom: "", cepTo: "", value: "11" },
    ]);
    expect(entries).toHaveLength(2);
    expect(errors[0]).toContain("aparece com valores diferentes");
  });
});

describe("Lista TDE", () => {
  it("importa nome | CNPJ | valor com cabeçalho e CNPJ com máscara", () => {
    const r = parseTdePaste(`NOME\tCNPJ\tVALOR\nCliente X\t11.222.333/0001-81\t15,00`);
    expect(r.error).toBeUndefined();
    expect(validateTde(r.rows).entries).toEqual([{ name: "Cliente X", cnpj: CNPJ, value: 15 }]);
  });

  it("explica por que o CNPJ foi recusado", () => {
    expect(cnpjProblem("1,12223E+13")).toContain("notação científica");
    expect(cnpjProblem("123.456.789-00")).toContain("CPF");
    expect(cnpjProblem("12.ABC.345/01DE-35")).toContain("letras");
    expect(cnpjProblem("1122233300018")).toContain("dígitos verificadores");
    expect(cnpjProblem("123")).toContain("só 3 dígitos");
  });

  it("recusa CNPJ inválido e CNPJ repetido com outro valor", () => {
    expect(parseTdePaste("Cliente X\t11222333000182\t15").error).toContain("dígitos verificadores");
    const { errors } = validateTde([
      { name: "A", cnpj: CNPJ, value: "15" },
      { name: "B", cnpj: CNPJ, value: "16" },
    ]);
    expect(errors[0]).toContain("repetido com outro valor");
  });

  it("aceita CPF, inclusive completado com zeros no formato de CNPJ", () => {
    expect(tdeDocument("00.020.771/7976-72")).toBe("20771797672");
    expect(tdeDocument("207.717.976-72")).toBe("20771797672");
    expect(tdeDocument("2077179767")).toBeNull();
    expect(tdeDocument("045.100.518-08")).toBe("04510051808");
    expect(tdeDocument("4510051808")).toBe("04510051808");
    expect(tdeDocument("38.485.069/0001-25")).toBe("38485069000125");
    expect(tdeDocument("00.020.771/7976-73")).toBeNull();
    const r = parseTdePaste(
      "GILBERTO ALVES DE OLIVEIRA\t00.020.771/7976-72 \tR$ 60,00\nANIZIO\t38.485.069/0001-25 \tR$ 40,00",
    );
    expect(r.error).toBeUndefined();
    expect(validateTde(r.rows).entries.map((e) => e.cnpj)).toEqual([
      "20771797672",
      "38485069000125",
    ]);
  });

  it("casa CPF do CT-e com o CPF da lista nas duas formas", () => {
    const list = [{ name: "Gilberto", cnpj: "20771797672", value: 60 }];
    expect(matchTde(list, { cnpj: "20771797672", name: "" })).toMatchObject({ value: 60 });
    expect(matchTde(list, { cnpj: "00020771797672", name: "" })).toMatchObject({ value: 60 });
    const padded = [{ name: "Afonso", cnpj: "00000659648610", value: 150 }];
    expect(matchTde(padded, { cnpj: "00659648610", name: "" })).toMatchObject({ value: 150 });
  });

  it("casa pelo CNPJ e não cobra destinatário fora da lista", () => {
    const list = [{ name: "Cliente X", cnpj: CNPJ, value: 15 }];
    expect(matchTde(list, { cnpj: CNPJ, name: "outro nome" })).toMatchObject({
      kind: "charge",
      value: 15,
    });
    expect(matchTde(list, { cnpj: "07523452000105", name: "Fulano" })).toMatchObject({
      kind: "none",
    });
  });
});

describe("TDA na auditoria", () => {
  it("cidade da lista vale antes do CEP; CEP fora das faixas não cobra", () => {
    const list = validateTda([
      { locality: "Cariacica/ES", cepFrom: "", cepTo: "", value: "12" },
      { locality: "", cepFrom: "29100000", cepTo: "29149999", value: "9" },
    ]).entries;
    expect(matchTda(list, { city: "CARIACICA", state: "ES", cep: null })).toMatchObject({
      kind: "charge",
      value: 12,
    });
    expect(matchTda(list, { city: "VITORIA", state: "ES", cep: "29120000" })).toMatchObject({
      kind: "charge",
      value: 9,
    });
    expect(matchTda(list, { city: "VITORIA", state: "ES", cep: "29200000" })).toMatchObject({
      kind: "none",
    });
    expect(matchTda(list, { city: "VITORIA", state: "ES", cep: null })).toMatchObject({
      kind: "pending",
    });
  });
});

describe("Gravação na versão da tabela", () => {
  const base = {
    carrier_id: "6f1f0f4e-1111-4a4a-8a8a-111111111111",
    branch_id: "6f1f0f4e-2222-4a4a-8a8a-222222222222",
    square_id: null,
    destination: "",
    valid_from: "2026-12-01",
    valid_until: null,
    commercial: {},
    calculation_rules: [],
    weight_bands: [],
    regions: [],
    notes: "",
    previous_version_id: null,
  };

  it("o schema aceita as listas junto da configuração e recusa CNPJ fora do padrão", () => {
    const tda_list = [{ locality: "Serra", cep_from: "", cep_to: "", value: 10 }];
    const tde_list = [{ name: "X", cnpj: CNPJ, value: 15 }];
    const trt_list = [{ locality: "Serra", cep_from: "", cep_to: "", value: null }];
    const ok = versionSchema.safeParse({
      ...base,
      configuration: { icms: "por_dentro", max_freight: false, tda_list, tde_list, trt_list },
    });
    expect(ok.success).toBe(true);
    const bad = versionSchema.safeParse({
      ...base,
      configuration: { tde_list: [{ name: "X", cnpj: "123", value: 1 }] },
    });
    expect(bad.success).toBe(false);
  });

  it("a nova versão herda as listas da versão anterior sem perder dados", () => {
    const configuration = {
      icms: "por_dentro",
      tda_list: [{ locality: "Serra/ES", cep_from: "", cep_to: "", value: 10.5 }],
      tde_list: [{ name: "X", cnpj: CNPJ, value: 15 }],
      trt_list: [
        { locality: "Serra/ES", cep_from: "", cep_to: "", value: null },
        { locality: "", cep_from: "29100000", cep_to: "29149999", value: 8 },
      ],
    };
    const lists = feeListsFromConfig(configuration);
    const again = {
      tda: validateTda(tdaToRows(lists.tda)).entries,
      tde: validateTde(tdeToRows(lists.tde)).entries,
      trt: validateTrt(trtToRows(lists.trt)).entries,
    };
    expect(again).toEqual({
      tda: configuration.tda_list,
      tde: configuration.tde_list,
      trt: configuration.trt_list,
    });
  });

  it("versão antiga sem listas abre com as guias vazias", () => {
    expect(feeListsFromConfig({ icms: "por_dentro" })).toEqual({ tda: [], tde: [], trt: [] });
    expect(feeListsFromConfig(null)).toEqual({ tda: [], tde: [], trt: [] });
  });
});

describe("Lista TRT", () => {
  it("importa localidade com ou sem valor, faixa de CEP e as 4 colunas", () => {
    const r = parseTrtPaste(
      [
        "LOCALIDADE\tVALOR",
        "Cariacica/ES\t12,50",
        "Serra\t",
        "Vitória",
        "29100-000\t29149-999",
        "29150000\t29150000\t4",
        "Vila Velha\t29100000\t29109999\t",
      ].join("\n"),
    );
    expect(r.error).toBeUndefined();
    const { entries, errors } = validateTrt(r.rows);
    expect(errors).toEqual([]);
    expect(entries.map((e) => [e.locality, e.cep_from, e.cep_to, e.value])).toEqual([
      ["Cariacica/ES", "", "", 12.5],
      ["Serra", "", "", null],
      ["Vitória", "", "", null],
      ["", "29100000", "29149999", null],
      ["", "29150000", "29150000", 4],
      ["Vila Velha", "29100000", "29109999", null],
    ]);
  });

  it("recusa valor inválido (vazio é aceito)", () => {
    expect(parseTrtPaste("Serra\tabc").error).toContain("valor inválido");
  });

  it("localidade vale antes do CEP; sem valor usa a regra; fora da lista não cobra", () => {
    const { entries } = validateTrt([
      { locality: "Vila Velha/ES", cepFrom: "29100000", cepTo: "29109999", value: "" },
      { locality: "", cepFrom: "29150000", cepTo: "29159999", value: "7" },
    ]);
    expect(matchTrt(entries, { city: "VILA VELHA", state: "ES", cep: null })).toBe("rule");
    expect(matchTrt(entries, { city: "Cariacica", state: "ES", cep: "29150100" })).toMatchObject({
      kind: "charge",
      value: 7,
    });
    expect(matchTrt(entries, { city: "Serra", state: "ES", cep: "29160000" })).toMatchObject({
      kind: "none",
    });
    expect(matchTrt(entries, { city: "Serra", state: "ES", cep: null })).toMatchObject({
      kind: "pending",
    });
  });
});

describe("valor em branco nas listas TDA e TDE", () => {
  it("aceita linha sem valor e devolve a regra da Tabela Comercial", () => {
    const tda = validateTda([{ locality: "Cariacica/ES", cepFrom: "", cepTo: "", value: "" }]);
    expect(tda.errors).toEqual([]);
    expect(tda.entries[0]?.value).toBeNull();
    expect(matchTda(tda.entries, { city: "CARIACICA", state: "ES", cep: null })).toBe("rule");
    const tde = validateTde([{ name: "Cliente X", cnpj: CNPJ, value: "" }]);
    expect(tde.errors).toEqual([]);
    expect(matchTde(tde.entries, { cnpj: CNPJ, name: "" })).toBe("rule");
    expect(parseTdePaste(`Cliente X\t${CNPJ}`).rows).toEqual([
      { name: "Cliente X", cnpj: CNPJ, value: "" },
    ]);
    expect(parseTdaPaste("Cariacica/ES").rows[0]).toMatchObject({
      locality: "Cariacica/ES",
      value: "",
    });
    expect(
      validateTda([{ locality: "Serra", cepFrom: "", cepTo: "", value: "abc" }]).errors,
    ).toHaveLength(1);
  });
});
