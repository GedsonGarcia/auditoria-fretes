import { describe, expect, it } from "vitest";
import type { AuditContext, AuditVersion } from "./cte-audit";
import { mapSilverCte } from "./cte-mapping";
import { GENERAL_LOCALITY } from "./square-localities";
import type { StoredOccurrence } from "./audit-occurrences";
import { COMMERCIAL_FIELDS, CUBAGE_FIELD } from "./freight-rules";
import {
  activeMonths,
  annualize,
  auditSavingItems,
  capture,
  carrierRecords,
  compare,
  costWith,
  dayBefore,
  initiativeMonths,
  monthRange,
  FEE_GROUPS,
  scaleVersion,
  simulateAdjustment,
  sumMonths,
  tablesFor,
  type SavingInitiative,
} from "./saving";

const CARRIER_CNPJ = "19694199000123";
const BRANCH_CNPJ = "05916095000101";

/** CT-e recebido pela filial (destinatário), vindo de Itajaí/SC, com peso só nas NF-es. */
const row = {
  id_cte: "1",
  nr_cte: "100",
  nr_chave_acesso_cte: "4".repeat(44),
  dt_emissao: "2026-11-20T15:00:00.000Z",
  nm_emitente: "TRANSPORTADORA EXEMPLO",
  nr_cnpj_cpf_emitente: CARRIER_CNPJ,
  nm_envolvido: "REDE ANCORA - ES",
  nm_remetente: "FORNECEDOR EXEMPLO",
  nr_cnpj_cpf_remetente: "11111111000111",
  nm_destinatario: "REDE ANCORA ES",
  nr_cnpj_cpf_destinatario: BRANCH_CNPJ,
  nm_municipio_inicio: "1 - ITJ - ITAJAI",
  sg_uf_inicio: "SC",
  nm_municipio_termino: "CARIACICA",
  sg_uf_termino: "ES",
  vl_total_prestacao_servico: "68.00",
  vl_total_carga: "1000.00",
  nr_notas_fiscais: "000001 | 000002",
  nr_chaves_acesso_notas: "A | B",
  remetente_email: "COMPRAS@FORNECEDOR.COM.BR",
  remetente_municipio: "ITAJAI",
  remetente_uf: "SC",
  destinatario_municipio: "CARIACICA",
  destinatario_uf: "ES",
  nf_total: "2",
  nf_com_peso: "2",
  nf_peso_bruto: "80.0000000000",
};

function version(over: Partial<AuditVersion> = {}): AuditVersion {
  return {
    id: "v1",
    carrier_id: "c1",
    branch_id: "b1",
    square_id: "sq-itajai",
    valid_from: "2026-01-01",
    valid_until: null,
    previous_version_id: null,
    created_at: "2026-01-01T00:00:00Z",
    commercial: {
      "FRETE VALOR (% SOBRE $ NF)": { value: 1, state: "provided" },
      "GRIS (% SOBRE $ NF)": { value: 0.3, state: "provided" },
      PEDÁGIO: { value: 5, state: "provided" },
    },
    calculation_rules: [],
    weight_bands: [{ weight: 100, value: 50 }],
    configuration: {
      peso_considerado: "real",
      composicao: "soma",
      frete_minimo_sobre: "frete_base",
      icms: "incluso",
    },
    ...over,
  };
}

function context(versions: AuditVersion[] = [version()]): AuditContext {
  return {
    carriers: [{ id: "c1", cnpj: CARRIER_CNPJ, legal_name: "TRANSP EX", display_name: "Exemplo" }],
    branches: [{ id: "b1", cnpj: BRANCH_CNPJ, name: "ES" }],
    squares: [
      { id: "sq-itajai", name: "Itajaí", state: "SC" },
      { id: "sq-sc", name: "Geral SC", state: "SC" },
    ],
    localities: [
      { square_id: "sq-itajai", name: "Itajaí" },
      { square_id: "sq-sc", name: GENERAL_LOCALITY },
    ],
    versions,
  };
}

const NEW_CNPJ = "22222222000122";
const record = mapSilverCte(row);
const recordNew = mapSilverCte({
  ...row,
  nr_cnpj_cpf_emitente: NEW_CNPJ,
  nr_chave_acesso_cte: "5".repeat(44),
});
/** Nova transportadora: faixa 40 em vez de 50, sem pedágio. */
const versionNew = version({
  id: "v2",
  carrier_id: "c2",
  commercial: {
    "FRETE VALOR (% SOBRE $ NF)": { value: 1, state: "provided" },
    "GRIS (% SOBRE $ NF)": { value: 0.3, state: "provided" },
  },
  weight_bands: [{ weight: 100, value: 40 }],
});
const ctx2: AuditContext = {
  ...context([version(), versionNew]),
  carriers: [
    { id: "c1", cnpj: CARRIER_CNPJ, legal_name: "TRANSP EX", display_name: "Exemplo" },
    { id: "c2", cnpj: NEW_CNPJ, legal_name: "NOVA", display_name: "Nova" },
  ],
};

const init = (over: Partial<SavingInitiative> = {}): SavingInitiative => ({
  id: "i1",
  kind: "troca",
  name: "Troca",
  branch_id: "b1",
  carrier_from_id: "c1",
  carrier_to_id: "c2",
  requested_pct: null,
  negotiated_pct: null,
  scope: null,
  fees: null,
  start_on: "2026-11-01",
  projected_12m: 1200,
  base_ctes: 10,
  base_cost: 680,
  notes: "",
  ...over,
});

describe("Saving de frete", () => {
  it("calcula o custo com o mesmo motor da auditoria", () => {
    // Faixa até 100 kg = 50; frete valor 1% de 1.000 = 10; GRIS 0,3% = 3; pedágio = 5.
    expect(costWith(record, [version()], context())).toBe(68);
  });

  it("reajuste linear em todas as taxas; não linear só nas marcadas", () => {
    const ctx = context();
    const cost = (fees: string[] | null) =>
      costWith(record, [scaleVersion(version(), 10, fees, "t")], ctx);
    expect(cost(null)).toBeCloseTo(74.8, 2); // 55 + 11 + 3,3 + 5,5
    expect(cost(["frete_peso", "frete_valor"])).toBeCloseTo(74, 2); // 55 + 11 + 3 + 5
    expect(cost(["frete_peso"])).toBeCloseTo(73, 2); // 55 + 10 + 3 + 5
    expect(cost(["gris", "pedagio"])).toBeCloseTo(68.8, 2); // 50 + 10 + 3,3 + 5,5
  });

  it("todas as taxas da tabela comercial estão no reajuste, menos o fator de cubagem", () => {
    const fields = new Set(FEE_GROUPS.flatMap((g) => g.fields));
    expect(COMMERCIAL_FIELDS.filter((f) => !fields.has(f))).toEqual([CUBAGE_FIELD]);
    expect([...fields].every((f) => (COMMERCIAL_FIELDS as readonly string[]).includes(f))).toBe(
      true,
    );
  });

  it("reajusta os valores das listas de TDE, TDA e TRT junto com a taxa", () => {
    const v = version({
      configuration: {
        ...(version().configuration as Record<string, unknown>),
        tda_list: [{ locality: "Itajaí", cep_from: "", cep_to: "", value: 20 }],
        tde_list: [{ name: "X", cnpj: "", value: null }],
      },
    } as Partial<AuditVersion>);
    const c = (fees: string[] | null) =>
      scaleVersion(v, 10, fees, "t").configuration as Record<string, { value: number | null }[]>;
    expect(c(null)["tda_list"]![0]!.value).toBe(22);
    expect(c(null)["tde_list"]![0]!.value).toBeNull();
    expect(c(["gris"])["tda_list"]![0]!.value).toBe(20);
  });

  it("não reajusta o fator de cubagem", () => {
    const commercial = version().commercial as Record<string, unknown>;
    const v = version({
      commercial: { ...commercial, "FATOR DE CUBAGEM": { value: 300, state: "provided" } },
    } as Partial<AuditVersion>);
    const scaled = scaleVersion(v, 10, null, "t").commercial as Record<string, unknown>;
    expect(scaled["FATOR DE CUBAGEM"]).toMatchObject({
      value: 300,
    });
  });

  it("simula o reajuste pedido e o negociado sobre os mesmos CT-es", () => {
    const r = simulateAdjustment([record, record], [version()], 10, 5, ["frete_peso"], context());
    // Pedido: 73 por CT-e; negociado: faixa 52,5 → 70,5.
    expect(r).toMatchObject({ ctes: 2, skipped: 0, atual: 136, pedido: 146, negociado: 141 });
    expect(r.saving).toBe(5);
  });

  it("simula o reajuste em tabela com mais de uma versão (tabela editada)", () => {
    // v2 substitui v1 com a mesma vigência: só v2 entra, e o reajuste calcula os CT-es.
    const v1 = version();
    const v2 = version({ id: "v2", previous_version_id: "v1" });
    const ctx = context([v1, v2]);
    const tables = tablesFor(ctx, "c1", "b1", "2026-11-01");
    expect(tables.map((v) => v.id)).toEqual(["v2"]);
    const r = simulateAdjustment([record], tables, 10, 5, ["frete_peso"], ctx);
    expect(r).toMatchObject({ ctes: 1, skipped: 0, atual: 68, pedido: 73 });
  });

  it("compara duas transportadoras nos mesmos CT-es", () => {
    const base = tablesFor(ctx2, "c1", "b1", "2026-11-01");
    const novo = tablesFor(ctx2, "c2", "b1", "2026-11-01");
    expect(compare([record], base, novo, ctx2)).toMatchObject({
      ctes: 1,
      base: 68,
      novo: 53,
      saving: 15,
    });
  });

  it("separa os CT-es da transportadora e da filial", () => {
    expect(carrierRecords([record, recordNew], ctx2, "c2", "b1")).toEqual([recordNew]);
    expect(carrierRecords([record, recordNew], ctx2, "c2", "outra")).toEqual([]);
  });

  it("usa a tabela vigente no dia e libera a validade para a comparação", () => {
    const old = version({ id: "v0", valid_from: "2025-01-01", valid_until: "2025-12-31" });
    const ctx = context([old, version()]);
    const list = tablesFor(ctx, "c1", "b1", "2025-06-01");
    expect(list.map((v) => v.id)).toEqual(["v0"]);
    expect(list[0]).toMatchObject({ valid_from: "0001-01-01", valid_until: null });
  });

  it("mede o realizado da troca nos CT-es da nova a partir do início", () => {
    const months = initiativeMonths(init(), [record, recordNew], ctx2);
    expect([...months.keys()]).toEqual(["2026-11"]);
    expect(months.get("2026-11")).toMatchObject({ ctes: 1, base: 68, novo: 53, saving: 15 });
    expect(initiativeMonths(init({ start_on: "2026-12-01" }), [recordNew], ctx2).size).toBe(0);
  });

  it("mede o reajuste: pedido − negociado, com o aumento aceito à parte", () => {
    const months = initiativeMonths(
      init({
        kind: "reajuste",
        carrier_from_id: "c1",
        carrier_to_id: "c1",
        requested_pct: 10,
        negotiated_pct: 5,
        scope: "nao_linear",
        fees: ["frete_peso"],
      }),
      [record],
      context(),
    );
    expect(months.get("2026-11")).toMatchObject({
      ctes: 1,
      base: 73,
      novo: 70.5,
      saving: 2.5,
      semReajuste: 68,
    });
  });

  it("soma meses, conta meses em vigor e calcula a captura", () => {
    const keys = monthRange("2026-09-15", "2026-12-02");
    expect(keys).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    const months = initiativeMonths(init(), [recordNew], ctx2);
    expect(sumMonths(months, keys).saving).toBe(15);
    expect(activeMonths(init(), keys)).toBe(2);
    expect(capture(150, 1200, 2)).toBeCloseTo(0.75);
    expect(capture(0, 1200, 0)).toBeNull();
    expect(annualize(300, 6)).toBe(600);
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
  });

  it("auditoria: resolvido é realizado no mês da resolução; abaixo da tabela não conta", () => {
    const occ = (over: Partial<StoredOccurrence>): StoredOccurrence => ({
      id: "x",
      cte_key: "4".repeat(44),
      cte_number: "1",
      type: "freight_difference",
      carrier: "Exemplo",
      branch: "ES",
      issued_on: "2026-09-10",
      description: "",
      amount: 12,
      status: "PENDENTE",
      ...over,
    });
    const items = auditSavingItems([
      occ({ id: "a", status: "RESOLVIDO", updated_at: "2026-10-05T10:00:00Z" }),
      occ({ id: "b", status: "EM ANÁLISE" }),
      occ({ id: "c", amount: -4 }),
      occ({ id: "d", type: "audit_pending", amount: null }),
    ]);
    expect(items.map((i) => [i.id, i.month, i.status])).toEqual([
      ["a", "2026-10", "RESOLVIDO"],
      ["b", "2026-09", "EM ANÁLISE"],
    ]);
  });
});
