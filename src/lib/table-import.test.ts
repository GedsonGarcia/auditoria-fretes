import { describe, expect, it } from "vitest";
import {
  bandOf,
  cellNumber,
  classify,
  gridToCells,
  matchSquare,
  parseFreightTable,
  parseNumber,
  type Cell,
} from "./table-import";

const sheet = (rows: string[][], name = "Tabela") => [{ name, rows: gridToCells(rows) }];
const values = (r: Record<string, { value: string }>) =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.value]));

describe("números e rótulos", () => {
  it("lê números no formato brasileiro", () => {
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("0,30")).toBe(0.3);
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber("1.234")).toBe(1234);
    expect(cellNumber("R$ 35,00 por CT-e")).toMatchObject({ value: 35, money: true });
    expect(cellNumber("0,15%")).toMatchObject({ value: 0.15, percent: true });
    expect(cellNumber("GRIS")).toBeNull();
  });

  it("reconhece sinônimos de taxas", () => {
    const field = (label: string, percent = false, money = false) => {
      const c = classify(label);
      return c?.kind === "field" ? c.field({ min: false, percent, money }) : c?.kind;
    };
    expect(field("Frete percentual")).toBe("FRETE VALOR (% SOBRE $ NF)");
    expect(field("% sobre NF")).toBe("FRETE VALOR (% SOBRE $ NF)");
    expect(field("Percentual sobre o valor da mercadoria")).toBe("FRETE VALOR (% SOBRE $ NF)");
    expect(field("Gatilho de peso")).toBe("FRETE PESO (GATILHO)");
    expect(field("Kg excedente")).toBe("FRETE PESO (GATILHO)");
    expect(field("Frete mínimo")).toBe("FRETE MÍNIMO");
    expect(field("Valor mínimo por CT-e")).toBe("FRETE MÍNIMO");
    expect(field("Gerenciamento de risco")).toBe("GRIS (% SOBRE $ NF)");
    expect(field("GRIS mínimo")).toBe("GRIS MÍNIMO");
    expect(field("Seguro (Ad Valorem)")).toBe("AD VALOREM (% SOBRE $ NF)");
    expect(field("Taxa de despacho")).toBe("DESPACHO (OU COLETA)");
    expect(field("Taxa de coleta")).toBe("DESPACHO (OU COLETA)");
    expect(field("Taxa de dificuldade de entrega")).toBe("TDE");
    expect(field("Restrição de trânsito")).toBe("TRT");
    expect(field("Fator de cubagem")).toBe("FATOR DE CUBAGEM");
    expect(field("Adicional de frete", true)).toBe("ADICIONAL DE FRETE - TAC (%)");
    expect(field("TAC", false, true)).toBe("ADICIONAL DE FRETE - TAC (R$)");
    expect(field("Pedágio por fração de 100 kg")).toBe("PEDÁGIO");
    expect(field("Taxa de agendamento")).toBeUndefined();
  });

  it("reconhece faixas de peso", () => {
    expect(bandOf("Até 10 kg")).toBe(10);
    expect(bandOf("0 a 10 kg")).toBe(10);
    expect(bandOf("11-20 kg")).toBe(20);
    expect(bandOf("De 1 a 2 t")).toBe(2000);
    expect(bandOf("Acima de 100 kg")).toBe("excess");
    expect(bandOf("Pedágio por 100 kg")).toBeNull();
    expect(classify("Até 30 kg")).toMatchObject({ kind: "band", weight: 30 });
  });
});

describe("leitura de tabelas", () => {
  it("lista de taxas com mínimos na mesma linha e conversões", () => {
    const r = parseFreightTable(
      sheet([
        ["TABELA DE FRETE - TRANSPORTES XYZ"],
        ["Frete percentual (sobre NF)", "0,80%"],
        ["Gatilho de peso (R$/t)", "950,00"],
        ["Frete mínimo", "R$ 65,00"],
        ["GRIS", "0,15%", "mínimo", "R$ 4,50"],
        ["Ad Valorem: 0,03% (mín. R$ 2,00)"],
        ["Pedágio (por fração de 100 kg)", "R$ 5,40"],
        ["Taxa de despacho", "R$ 12,00"],
        ["Cubagem", "300 kg/m³"],
        ["TDE", "-"],
        ["TAC", "2%"],
        ["Taxa de agendamento", "R$ 50,00"],
      ]),
    );
    expect(values(r.defaults)).toEqual({
      "FRETE VALOR (% SOBRE $ NF)": "0.8",
      "FRETE PESO (GATILHO)": "0.95",
      "FRETE MÍNIMO": "65",
      "GRIS (% SOBRE $ NF)": "0.15",
      "GRIS MÍNIMO": "4.5",
      "AD VALOREM (% SOBRE $ NF)": "0.03",
      "ADV MÍNIMO": "2",
      PEDÁGIO: "5.4",
      "DESPACHO (OU COLETA)": "12",
      "FATOR DE CUBAGEM": "300",
      "ADICIONAL DE FRETE - TAC (%)": "2",
    });
    expect(r.defaults["FRETE PESO (GATILHO)"]?.note).toMatch(/R\$\/t/);
    expect(r.unknown.map((u) => u.text)).toEqual(["Taxa de agendamento | R$ 50,00"]);
    expect(r.defaults["GRIS MÍNIMO"]?.source).toBe("Tabela, linha 5");
  });

  it("percentual guardado como fração no Excel vira %", () => {
    const r = parseFreightTable(sheet([["GRIS", "0,0015"]]));
    expect(r.defaults["GRIS (% SOBRE $ NF)"]).toMatchObject({ value: "0.15" });
  });

  it("matriz com uma linha por praça", () => {
    const r = parseFreightTable(
      sheet([
        [
          "Destino",
          "UF",
          "Até 10 kg",
          "Até 20 kg",
          "Até 30 kg",
          "Excedente (R$/kg)",
          "Frete valor %",
          "Pedágio",
        ],
        ["Capital", "SP", "25,00", "30,00", "35,00", "0,90", "0,5", "4,20"],
        ["Interior", "SP", "28,00", "34,00", "40,00", "1,05", "0,6", "4,20"],
        [],
        ["GRIS", "0,20%"],
      ]),
    );
    expect(r.regions).toHaveLength(2);
    const [capital, interior] = r.regions;
    expect(capital).toMatchObject({ label: "Capital - SP", state: "SP" });
    expect(capital?.bands).toEqual([
      { weight: "10", value: "25" },
      { weight: "20", value: "30" },
      { weight: "30", value: "35" },
    ]);
    expect(values(capital!.values)).toEqual({
      "FRETE PESO (GATILHO)": "0.9",
      "FRETE VALOR (% SOBRE $ NF)": "0.5",
      PEDÁGIO: "4.2",
    });
    expect(interior?.values["FRETE PESO (GATILHO)"]?.value).toBe("1.05");
    expect(r.defaults["GRIS (% SOBRE $ NF)"]?.value).toBe("0.2");
  });

  it("Excel com cabeçalho mesclado em duas linhas e coluna de prazo", () => {
    const r = parseFreightTable(
      sheet([
        ["Origem", "Destino", "Frete Peso", "", "", "Prazo (dias)", "GRIS"],
        ["", "", "Até 10", "Até 20", "Acima de 20 (R$/kg)", "", ""],
        ["Vitória", "Campinas", "30", "38", "1,2", "3", "0,1%"],
      ]),
    );
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]?.label).toBe("Campinas");
    expect(r.regions[0]?.bands).toEqual([
      { weight: "10", value: "30" },
      { weight: "20", value: "38" },
    ]);
    expect(values(r.regions[0]!.values)).toEqual({
      "FRETE PESO (GATILHO)": "1.2",
      "GRIS (% SOBRE $ NF)": "0.1",
    });
  });

  it("matriz transposta (uma coluna por praça)", () => {
    const r = parseFreightTable(
      sheet([
        ["Faixa de peso", "São Paulo", "Rio de Janeiro"],
        ["0 a 10 kg", "20,00", "25,00"],
        ["11 a 20 kg", "26,00", "31,00"],
        ["Kg excedente", "0,85", "0,95"],
        ["Frete mínimo", "45,00", "50,00"],
      ]),
    );
    expect(r.regions.map((x) => x.label)).toEqual(["São Paulo", "Rio de Janeiro"]);
    expect(r.regions[1]?.bands).toEqual([
      { weight: "10", value: "25" },
      { weight: "20", value: "31" },
    ]);
    expect(values(r.regions[0]!.values)).toEqual({
      "FRETE PESO (GATILHO)": "0.85",
      "FRETE MÍNIMO": "45",
    });
  });

  it("PDF: cabeçalho em duas linhas e números alinhados à direita", () => {
    const at = (text: string, x0: number, x1: number): Cell => ({ text, x0, x1 });
    const r = parseFreightTable([
      {
        name: "Página 1",
        rows: [
          [
            at("Destino", 40, 80),
            at("Frete", 160, 190),
            at("Frete", 240, 270),
            at("GRIS", 320, 345),
          ],
          [at("Peso (R$/kg)", 150, 210), at("Valor (%)", 232, 280), at("(%)", 325, 340)],
          [
            at("Belo Horizonte - MG", 40, 130),
            at("0,72", 190, 210),
            at("0,45", 262, 280),
            at("0,12", 330, 345),
          ],
          [at("Fora da tabela de praças", 40, 160)],
          [at("Taxa de despacho R$ 9,90", 40, 170)],
        ],
      },
    ]);
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]).toMatchObject({ label: "Belo Horizonte - MG", state: "MG" });
    expect(values(r.regions[0]!.values)).toEqual({
      "FRETE PESO (GATILHO)": "0.72",
      "FRETE VALOR (% SOBRE $ NF)": "0.45",
      "GRIS (% SOBRE $ NF)": "0.12",
    });
    expect(r.defaults["DESPACHO (OU COLETA)"]?.value).toBe("9.9");
  });

  it("avisa valor em unidade errada e tabela sem taxas", () => {
    const r = parseFreightTable(sheet([["Taxa de despacho", "20%"]]));
    expect(r.defaults["DESPACHO (OU COLETA)"]).toBeUndefined();
    expect(r.warnings.join(" ")).toMatch(/DESPACHO \(OU COLETA\): veio em %/);
    expect(parseFreightTable(sheet([["Nada aqui"]])).warnings[0]).toMatch(/Nenhuma taxa/);
  });
});

describe("praças", () => {
  const squares = [
    { id: "1", name: "CAPITAL", state: "SP", code: "SPC" },
    { id: "2", name: "INTERIOR", state: "SP", code: null },
    { id: "3", name: "CAPITAL", state: "RJ", code: null },
    { id: "4", name: "BELO HORIZONTE", state: "MG", code: null },
  ];
  it("associa pelo nome, UF e código", () => {
    expect(matchSquare({ label: "Capital - SP", state: "SP" }, squares)?.id).toBe("1");
    expect(matchSquare({ label: "SPC", state: "" }, squares)?.id).toBe("1");
    expect(matchSquare({ label: "Belo Horizonte", state: "" }, squares)?.id).toBe("4");
    expect(matchSquare({ label: "Capital", state: "" }, squares)).toBeNull();
    expect(matchSquare({ label: "Curitiba", state: "PR" }, squares)).toBeNull();
    const named = [
      { id: "a", name: "RAPIDO VELOSTER- CAPITAL", state: "SP" },
      { id: "b", name: "RAPIDO VELOSTER- INTERIOR", state: "SP" },
    ];
    expect(matchSquare({ label: "Interior - SP", state: "SP" }, named)?.id).toBe("b");
  });
});

describe("TDE e TDA com percentual e mínimo", () => {
  it("lê valor fixo, percentual e mínimo", () => {
    const r = parseFreightTable(
      sheet([
        ["TDE: 20% sobre o frete, mínimo R$ 80,00"],
        ["TDA", "R$ 45,00"],
        ["Difícil acesso (%)", "10"],
        ["TDA mínima", "R$ 30,00"],
      ]),
    );
    expect(values(r.defaults)).toEqual({
      "TDE (%)": "20",
      "TDE MÍNIMO": "80",
      TDA: "45",
      "TDA (%)": "10",
      "TDA MÍNIMO": "30",
    });
  });
});

describe("casos de arquivos reais", () => {
  it("faixa até 100 kg, excedente por praça e textos corridos", () => {
    const r = parseFreightTable(
      sheet([
        ["Faixa de peso", "Vitória", "São Paulo"],
        ["0 a 20 kg", "25", "35"],
        ["51 a 100 kg", "60", "80"],
        ["Excedente por kg", "0.7", "0.95"],
        [],
        ["GRIS (gerenciamento de risco): 0,15% sobre o valor da NF - mínimo R$ 4,50"],
        ["Cubagem: 300 kg/m³"],
        ["Pedágio: R$ 6,20 por fração de 100 kg"],
        ["Validade: 01/01/2027 a 31/12/2027"],
      ]),
    );
    expect(r.regions[1]?.bands.map((b) => b.weight)).toEqual(["20", "100"]);
    expect(r.regions[1]?.values["FRETE PESO (GATILHO)"]?.value).toBe("0.95");
    expect(values(r.defaults)).toEqual({
      "GRIS (% SOBRE $ NF)": "0.15",
      "GRIS MÍNIMO": "4.5",
      "FATOR DE CUBAGEM": "300",
      PEDÁGIO: "6.2",
    });
    expect(r.unknown).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});
