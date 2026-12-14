import { describe, expect, it } from "vitest";
import { regionsFromVersion, regionsToRecord, tableStatus } from "./table-regions";

const base = {
  id: "v1",
  carrier_id: "c1",
  previous_version_id: null,
  created_at: "2026-01-01T00:00:00Z",
  commercial: {},
  calculation_rules: [],
  weight_bands: [],
  configuration: {},
};

describe("Regiões da tabela de frete", () => {
  it("lê as regiões gravadas e devolve no mesmo formato ao salvar", () => {
    const regions = regionsFromVersion({
      ...base,
      regions: [
        {
          square_id: "sq-1",
          commercial: {
            PEDÁGIO: { value: 4.5, state: "provided" },
            TDE: { value: null, state: "not_applicable" },
          },
          weight_bands: [{ weight: 50, value: 40 }],
        },
        { commercial: {} }, // sem praça: ignorada
      ],
    });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.values["PEDÁGIO"]).toEqual({ value: "4.5", na: false });
    expect(regions[0]!.values["TDE"]).toEqual({ value: "", na: true });
    expect(regions[0]!.bands[0]).toEqual({ weight: "50", value: "40" });

    const saved = regionsToRecord(regions);
    expect(saved[0]!.square_id).toBe("sq-1");
    expect(saved[0]!.commercial["PEDÁGIO"]).toEqual({ value: 4.5, state: "provided" });
    expect(saved[0]!.commercial["TDE"]).toEqual({ value: null, state: "not_applicable" });
    // Campo em branco é gravado como não aplicável.
    expect(saved[0]!.commercial["GRIS MÍNIMO"]).toEqual({ value: null, state: "not_applicable" });
    expect(saved[0]!.weight_bands).toEqual([{ weight: 50, value: 40 }]);
  });

  it("versões antigas, sem regiões, continuam valendo só com os valores padrão", () => {
    expect(regionsFromVersion(base)).toEqual([]);
  });
});

describe("Situação da tabela", () => {
  const provided = { value: 1, state: "provided" };
  const missing = { value: null, state: "missing" };
  const na = { value: null, state: "not_applicable" };
  const base = { valid_from: "2026-11-26", valid_until: "2027-11-26" };

  it("tabela completa e dentro da vigência fica Vigente", () => {
    const st = tableStatus({ ...base, commercial: { A: provided, B: na } }, "2026-12-01");
    expect(st).toEqual({ label: "Vigente", tone: "green" });
  });

  it("componente em branco é não aplicável; só aponta praça sem nenhum valor", () => {
    const st = (regions: unknown[]) =>
      tableStatus(
        { ...base, commercial: { A: missing, B: missing }, regions },
        "2026-12-01",
        () => "SC INTERIOR",
      );
    // Padrão todo em branco é permitido quando a tabela só atende as praças.
    expect(st([{ square_id: "sq1", commercial: { A: provided, B: missing } }])).toEqual({
      label: "Vigente",
      tone: "green",
    });
    expect(st([{ square_id: "sq1", commercial: { A: missing, B: na } }])).toEqual({
      label: "Sem valores: SC INTERIOR",
      tone: "red",
    });
    expect(tableStatus({ ...base, commercial: { A: missing } }, "2026-12-01").label).toBe(
      "Sem valores: tabela em branco",
    );
  });

  it("indica vigência futura e vencida", () => {
    const commercial = { A: provided };
    expect(tableStatus({ ...base, commercial }, "2026-11-01").label).toBe(
      "Vigente a partir de 26/11/2026",
    );
    expect(tableStatus({ ...base, commercial }, "2027-12-01").label).toBe("Vencida em 26/11/2027");
  });
});
