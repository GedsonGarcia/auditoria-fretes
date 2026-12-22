import { describe, expect, it } from "vitest";
import type { AuditContext, AuditVersion } from "./cte-audit";
import { mapSilverCte } from "./cte-mapping";
import { GENERAL_LOCALITY } from "./square-localities";
import {
  bidCost,
  comparable,
  emptySlot,
  groupLanes,
  offerVersion,
  offerVersions,
  periodMonths,
  scores,
  slotResult,
  type BidSlot,
} from "./bid";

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

const slot = (patch: Partial<BidSlot> = {}): BidSlot => ({
  ...emptySlot("p1", "cadastrada"),
  carrierId: "c1",
  versionId: "v1",
  ...patch,
});

describe("BID de frete", () => {
  const ctx = context();
  const record = mapSilverCte(row);

  it("calcula a tabela cadastrada com o mesmo valor da auditoria", () => {
    // Faixa até 100 kg = 50; frete valor 1% de 1.000 = 10; GRIS 0,3% = 3; pedágio = 5.
    const v = offerVersion(slot(), ctx.versions, "b1");
    expect(bidCost(record, v, ctx)).toEqual({ status: "ok", value: 68 });
  });

  it("aplica o ajuste geral e os componentes alterados da proposta", () => {
    const desconto = offerVersion(slot({ adjustPct: "-10" }), ctx.versions, "b1");
    expect(bidCost(record, desconto, ctx)).toEqual({ status: "ok", value: 61.2 });
    const semGris = offerVersion(
      slot({ kind: "proposta", name: "Nova", overrides: { "GRIS (% SOBRE $ NF)": "" } }),
      ctx.versions,
      "b1",
    );
    expect(bidCost(record, semGris, ctx)).toEqual({ status: "ok", value: 65 });
  });

  it("todas as filiais: cadastrada usa as tabelas vigentes de cada filial", () => {
    const v2 = version({ id: "v2", branch_id: "b2" });
    const all = context([version(), v2]);
    all.branches.push({ id: "b2", cnpj: "11111111000191", name: "SP" });
    const list = offerVersions(slot({ adjustPct: "-10" }), all.versions, {
      branchIds: ["b1", "b2"],
      day: "2026-11-01",
    });
    expect(list.map((v) => v.branch_id).sort()).toEqual(["b1", "b2"]);
    expect(new Set(list.map((v) => v.carrier_id)).size).toBe(1);
    // O CT-e da filial b1 é calculado pela tabela de b1, com o ajuste: igual à filial única.
    expect(bidCost(record, list, all)).toEqual({ status: "ok", value: 61.2 });
    const proposta = offerVersions(
      slot({ kind: "proposta", name: "Nova", versionId: "" }),
      all.versions,
      { branchIds: ["b1", "b2"], day: "2026-11-01" },
    );
    expect(proposta.map((v) => v.branch_id)).toEqual(["b1", "b2"]);
    const lanes = groupLanes([record], all, "uf", true);
    expect(lanes[0]!.label).toMatch(/^ES → /);
  });

  it("reajuste não linear: só as taxas escolhidas recebem o ajuste", () => {
    // 50 + 10 + 3 + 5 = 68. Com +10% só no frete peso (faixa 50 -> 55): 73.
    const pesoSo = offerVersion(
      slot({ adjustPct: "10", adjustScope: "nao_linear", adjustFees: ["frete_peso"] }),
      ctx.versions,
      "b1",
    );
    expect(bidCost(record, pesoSo, ctx)).toEqual({ status: "ok", value: 73 });
    // +10% em GRIS e pedágio: 50 + 10 + 3,3 + 5,5 = 68,8.
    const taxas = offerVersion(
      slot({ adjustPct: "10", adjustScope: "nao_linear", adjustFees: ["gris", "pedagio"] }),
      ctx.versions,
      "b1",
    );
    expect(bidCost(record, taxas, ctx)).toEqual({ status: "ok", value: 68.8 });
    // Linear: +10% em tudo = 74,8.
    const linear = offerVersion(slot({ adjustPct: "10" }), ctx.versions, "b1");
    expect(bidCost(record, linear, ctx)).toEqual({ status: "ok", value: 74.8 });
  });

  it("proposta sem base atende todos os destinos; praça que não atende fica sem cobertura", () => {
    const nova = offerVersion(
      slot({
        kind: "proposta",
        name: "Nova",
        versionId: "",
        overrides: { "FRETE MÍNIMO": "90" },
        bands: [{ weight: "100", value: "40" }],
      }),
      ctx.versions,
      "b1",
    );
    expect(bidCost(record, nova, ctx)).toEqual({ status: "ok", value: 90 });
    const outraPraca = context([version({ square_id: "sq-sc" })]);
    outraPraca.localities = [];
    const v = offerVersion(slot(), outraPraca.versions, "b1");
    expect(bidCost(record, v, outraPraca).status).toBe("uncovered");
  });

  it("soma por rota e completa o total com o valor pago onde não atende", () => {
    const lanes = groupLanes([record], ctx, "uf");
    expect(lanes.map((l) => l.label)).toEqual(["SC"]);
    const ok = slotResult(lanes, offerVersion(slot({ adjustPct: "-10" }), ctx.versions, "b1"), ctx);
    expect(ok).toMatchObject({ cost: 61.2, covered: 1, paidGap: 0 });
    const outra = context([version({ square_id: "sq-sc" })]);
    outra.localities = [];
    const gap = slotResult(lanes, offerVersion(slot(), outra.versions, "b1"), outra);
    expect(gap).toMatchObject({ cost: 0, covered: 0, uncovered: 1, paidGap: 68 });
    expect(comparable(gap)).toBe(68);
  });

  it("nota ponderada: menor custo e prazo valem 10, sem informação vale 5", () => {
    const [a, b] = scores(
      [
        { comparable: 100, coverage: 1, leadTime: 2, quality: 8, sla: null },
        { comparable: 125, coverage: 0.5, leadTime: null, quality: null, sla: 95 },
      ],
      { custo: 50, prazo: 20, cobertura: 15, qualidade: 10, sla: 5 },
    );
    expect(a).toMatchObject({ custo: 10, prazo: 10, cobertura: 10, qualidade: 8, sla: 5 });
    expect(b).toMatchObject({ custo: 8, prazo: 5, cobertura: 5, qualidade: 5, sla: 9.5 });
    expect(a!.final).toBeGreaterThan(b!.final);
  });

  it("projeta o período em meses", () => {
    expect(periodMonths("2026-09-01", "2026-11-30")).toBeCloseTo(2.99, 1);
  });
});

describe("laneResult", () => {
  it("rota ausente no resultado conta como vazia em vez de quebrar a tela", async () => {
    const { laneResult } = await import("./bid");
    const result = {
      cost: 10,
      paidCovered: 9,
      covered: 1,
      uncovered: 0,
      failed: 0,
      paidGap: 0,
      lanes: { SP: { cost: 10, paidCovered: 9, covered: 1, uncovered: 0, failed: 0, paidGap: 0 } },
      reasons: {},
    };
    expect(laneResult(result, "SP").covered).toBe(1);
    expect(laneResult(result, "RJ")).toEqual({
      cost: 0,
      paidCovered: 0,
      covered: 0,
      uncovered: 0,
      failed: 0,
      paidGap: 0,
    });
  });
});
