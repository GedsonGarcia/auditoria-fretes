import { describe, expect, it } from "vitest";
import { groupedFreight, withCrossFindings } from "./cte-cross-checks";
import {
  auditCte,
  findTableVersion,
  freightBaseParts,
  tariffRoute,
  type AuditContext,
  type AuditVersion,
} from "./cte-audit";
import { mapSilverCte } from "./cte-mapping";
import { applyCorrection } from "./cte-correction";
import { GENERAL_LOCALITY } from "./square-localities";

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

describe("Mapeamento com dados das tabelas bronze", () => {
  it("usa o peso bruto das NF-es só quando todas têm peso", () => {
    const record = mapSilverCte(row);
    expect(record.weight).toBe("80,00 (NF-e)");
    expect(record.source).toMatchObject({
      realWeightKg: 80,
      realWeightSource: "nfe",
      senderEmail: "COMPRAS@FORNECEDOR.COM.BR",
      originCity: "ITAJAI",
      issuedOn: "2026-11-20",
    });
    const partial = mapSilverCte({ ...row, nf_com_peso: "1", nf_peso_bruto: "30" });
    expect(partial.weight).toBe("Sem peso em 1 de 2 NF-e(s)");
    expect(partial.weight).not.toContain("30");
    expect(partial.source?.realWeightKg).toBeNull();
  });

  it("prefere o peso real do CT-e e limpa prefixos de rota do município", () => {
    const record = mapSilverCte({
      ...row,
      remetente_municipio: null,
      ds_quantidades_carga: "PESO REAL - 95.50 | M3 - 0.40 | VOLUMES - 3.00",
    });
    expect(record.source).toMatchObject({
      realWeightKg: 95.5,
      realWeightSource: "cte",
      cubicMeters: 0.4,
      originCity: "ITAJAI",
    });
  });

  it("usa a base de cálculo quando maior que o peso real e o único peso informado", () => {
    const weight = (q: string) => mapSilverCte({ ...row, ds_quantidades_carga: q }).source;
    expect(weight("PESO REAL - 100 | PESO BASE DE CALCULO - 130")).toMatchObject({
      realWeightKg: 130,
      realWeightSource: "cte-base",
      cteWeights: { realKg: 100, baseKg: 130 },
    });
    expect(weight("PESO REAL - 150 | PESO BASE DE CALCULO - 130")).toMatchObject({
      realWeightKg: 150,
      realWeightSource: "cte",
    });
    expect(weight("PESO BASE DE CALCULO - 42")).toMatchObject({
      realWeightKg: 42,
      realWeightSource: "cte-base",
    });
    expect(weight("PESO TAXADO - 61 | M3 - 0.2")).toMatchObject({ realWeightKg: 61 });
  });

  it("aceita decimais em notação científica da origem", () => {
    expect(mapSilverCte({ ...row, vl_total_carga: "0E-10" }).merchandise).toEqual({
      status: "informed",
      value: 0,
    });
  });
});

describe("Auditoria automática do CT-e", () => {
  it("calcula pela tabela vigente e marca conforme (preliminar, peso das NF-es)", () => {
    // Faixa até 100 kg = 50; frete valor 1% de 1.000 = 10; GRIS 0,3% = 3; pedágio 1 fração = 5.
    const audited = auditCte(mapSilverCte(row), context());
    expect(audited.audited).toEqual({ status: "informed", value: 68 });
    expect(audited.auditOutcome).toBe("conforme");
    expect(audited.auditPreliminary).toBe(true);
    expect(audited.status).toBe("Conforme a tabela (preliminar)");
    expect(audited.tableVersion).toContain("praça Itajaí · SC");
    expect(audited.calculationMemory).toContain("soma do peso bruto das 2 NF-e(s)");
    expect(audited.components.map((c) => [c.name, c.audited])).toEqual([
      ["Frete Peso", { status: "informed", value: 50 }],
      ["Frete Valor", { status: "informed", value: 10 }],
      ["GRIS", { status: "informed", value: 3 }],
      ["Pedágio", { status: "informed", value: 5 }],
    ]);
  });

  it("tabela com ICMS por dentro usa a alíquota informada no CT-e", () => {
    // Subtotal 68 (ver teste acima); ICMS 12% por dentro: 68 / 0,88 − 68 = 9,27 → 77,27.
    const porDentro = context([
      version({ configuration: { ...(version().configuration as object), icms: "por_dentro" } }),
    ]);
    const audited = auditCte(
      mapSilverCte({ ...row, vl_total_prestacao_servico: "77.27", icms_aliquota: "12" }),
      porDentro,
    );
    expect(audited.audited).toEqual({ status: "informed", value: 77.27 });
    expect(audited.auditOutcome).toBe("conforme");
    expect(audited.calculationMemory).toMatch(/ICMS por dentro: R\$\s9,27 \(alíquota de 12%/);
  });

  it("calcula o frete agrupado de CT-es que poderiam ter ido juntos", () => {
    const ctx = context([version()]);
    const one = auditCte(mapSilverCte(row), ctx);
    const two = { ...one, key: "9".repeat(44), number: "999" };
    const result = groupedFreight([one, two], ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Cobrado separado = 2 × frete do CT-e; agrupado = tabela com mercadoria e peso somados.
    const charged = one.freight.status === "informed" ? one.freight.value : 0;
    expect(result.separate).toBeCloseTo(2 * charged, 2);
    expect(result.difference).toBeCloseTo(result.separate - result.grouped, 2);
    const single = one.audited.status === "informed" ? one.audited.value : 0;
    // Taxas por CT-e (despacho etc.) entram uma vez só: o agrupado não passa de 2 × separado.
    expect(result.grouped).toBeLessThanOrEqual(2 * single + 0.01);
    expect(result.grouped).toBeGreaterThan(single);

    const findings = withCrossFindings([one, two], ctx)[0]!.findings!;
    const grouping = findings.find((f) => f.type === "grouping");
    expect(grouping?.grouped?.value).toBeCloseTo(result.grouped, 2);
    expect(grouping?.text).toMatch(/Frete agrupado pela tabela: R\$/);
  });

  it("aponta mercadoria abaixo do mínimo de embarque da tabela", () => {
    const withMin = (min: number) =>
      context([
        version({ configuration: { ...(version().configuration as object), min_goods: min } }),
      ]);
    const merchandise = mapSilverCte(row).merchandise;
    const value = merchandise.status === "informed" ? merchandise.value : 0;
    const below = auditCte(mapSilverCte(row), withMin(value + 500));
    expect(below.findings?.[0]?.type).toBe("min_goods");
    expect(below.findings?.[0]?.text).toMatch(/abaixo do mínimo de embarque da tabela/);
    expect(auditCte(mapSilverCte(row), withMin(value)).findings).toBeUndefined();
    expect(auditCte(mapSilverCte(row), context([version()])).findings).toBeUndefined();
  });

  it("usa o peso cubado informado no CT-e quando não há m³", () => {
    // Peso taxado (fator 300): o CT-e traz o peso cubado (120 kg) maior que o real (95,5 kg).
    const taxado = context([
      version({
        configuration: { ...(version().configuration as object), peso_considerado: "taxado" },
        commercial: {
          ...(version().commercial as object),
          "FATOR DE CUBAGEM": { value: 300, state: "provided" },
        },
      }),
    ]);
    const audited = auditCte(
      mapSilverCte({ ...row, ds_quantidades_carga: "PESO REAL - 95.5 | PESO CUBADO - 120" }),
      taxado,
    );
    expect(audited.auditPreliminary).toBe(false);
    expect(audited.calculationMemory).toContain("(informado no CT-e)");
    expect(audited.calculationMemory).toMatch(/Peso considerado: 120,00 kg/);
  });

  it("correção de dados: m³ informado passa a contar o peso cubado; taxa forçada não cobra", () => {
    const taxado = context([
      version({
        configuration: { ...(version().configuration as object), peso_considerado: "taxado" },
        commercial: {
          ...(version().commercial as object),
          "FATOR DE CUBAGEM": { value: 300, state: "provided" },
        },
      }),
    ]);
    const base = mapSilverCte({ ...row, ds_quantidades_carga: "PESO REAL - 95.5" });
    const before = auditCte(base, taxado);
    expect(before.auditPreliminary).toBe(true);
    const corrected = applyCorrection(base, {
      id: "c",
      cte_key: base.key,
      action: "corrigir",
      fields: { cubic_meters: 0.5 },
      original: {},
      reason: "XML sem cubagem; m³ conforme romaneio",
    });
    const after = auditCte(corrected, taxado);
    expect(after.auditPreliminary).toBe(false);
    expect(after.calculationMemory).toMatch(/Peso considerado: 150,00 kg/);
    expect(after.calculationMemory).toContain("Dados corrigidos");
    expect(after.calculationMemory).toContain("Cubagem (m³): 0,5 (XML: não informado)");
  });

  it("aponta cobrança acima da tabela com a diferença", () => {
    const audited = auditCte(
      mapSilverCte({ ...row, vl_total_prestacao_servico: "80.00" }),
      context(),
    );
    expect(audited.auditOutcome).toBe("acima");
    expect(audited.status).toMatch(/^Cobrado R\$\s12,00 acima da tabela \(preliminar\)$/);
  });

  it("compara com os componentes que o CT-e traz", () => {
    const audited = auditCte(
      mapSilverCte({
        ...row,
        ds_quantidades_carga: "PESO REAL - 80.00",
        ds_componentes_valor_prestacao: "FRETE PESO - 55.00 | PEDAGIO - 5.00 | OUTROS - 8.00",
      }),
      context(),
    );
    expect(audited.auditPreliminary).toBe(false);
    expect(audited.components[0]).toMatchObject({
      name: "FRETE PESO",
      carrier: { status: "informed", value: 55 },
      audited: { status: "informed", value: 50 },
    });
    expect(audited.components[2]?.audited).toEqual({ status: "not-applicable" });
  });

  it("prefere a praça com a localidade exata à praça geral da UF", () => {
    const ctx = context([
      version({ id: "geral", square_id: "sq-sc" }),
      version({ id: "exata", square_id: "sq-itajai" }),
    ]);
    const found = findTableVersion(ctx, "c1", "b1", "2026-11-20", { city: "Itajai", state: "SC" });
    expect(found.match?.version.id).toBe("exata");
  });

  it("fica pendente, sem estimar, quando falta dado ou tabela", () => {
    const base = mapSilverCte(row);
    expect(auditCte(base, { ...context(), carriers: [] }).status).toMatch(
      /transportadora não cadastrada/,
    );
    expect(auditCte(base, context([])).status).toMatch(/sem tabela vigente/);
    expect(auditCte(base, context([version({ valid_until: "2026-10-31" })])).status).toMatch(
      /sem tabela vigente/,
    );
    expect(auditCte(base, context([version({ id: "a" }), version({ id: "b" })])).status).toMatch(
      /mais de uma tabela/,
    );
    expect(
      auditCte(
        base,
        context([version({ configuration: { icms: "por_dentro", composicao: "soma" } })]),
      ).status,
    ).toMatch(/ICMS por dentro/);
    const semPeso = auditCte(mapSilverCte({ ...row, nf_com_peso: "1" }), context());
    expect(semPeso).toMatchObject({ auditOutcome: "pendente", audited: { status: "pending" } });
    expect(semPeso.calculationMemory).toContain("Nenhum valor foi estimado");
    expect(semPeso.status).toContain("1 de 2 NF-e(s) sem peso");
    const saidaAncora = auditCte(
      mapSilverCte({
        ...row,
        nf_total: "3",
        nf_com_peso: "0",
        nf_peso_bruto: null,
        nf_fora_base: "3",
        nf_fora_base_ancora: "2",
      }),
      context(),
    );
    expect(saidaAncora.status).toBe(
      "Pendente: peso indisponível: o CT-e não traz o peso real e 3 de 3 NF-e(s) sem peso; " +
        "2 emitida(s) pela Rede ANCORA, fora da base de NF-e do Broker; 1 fora da base de NF-e do Broker",
    );
    expect(saidaAncora.weight).toBe("Sem peso em 3 de 3 NF-e(s)");
  });
});

describe("Tabela única com valores por região", () => {
  // Mesma tabela (sem praça): padrão com GRIS 0,3%; região Itajaí com GRIS 1% e faixa de R$ 60.
  const regional = version({
    square_id: null,
    regions: [
      {
        square_id: "sq-itajai",
        commercial: {
          "FRETE VALOR (% SOBRE $ NF)": { value: 1, state: "provided" },
          "GRIS (% SOBRE $ NF)": { value: 1, state: "provided" },
          PEDÁGIO: { value: 5, state: "provided" },
        },
        weight_bands: [{ weight: 100, value: 60 }],
      },
    ],
  });

  it("usa os valores da região que atende a cidade de origem", () => {
    // 60 + 10 (1% de 1.000) + 10 (GRIS 1%) + 5 (pedágio) = 85
    const audited = auditCte(mapSilverCte(row), context([regional]));
    expect(audited.audited).toEqual({ status: "informed", value: 85 });
    expect(audited.tableVersion).toContain("região Itajaí · SC");
  });

  it("fora das praças da tabela fica pendente, sem usar os valores gerais", () => {
    const audited = auditCte(
      mapSilverCte({
        ...row,
        remetente_municipio: "JOINVILLE",
        remetente_uf: "PR",
        sg_uf_inicio: "PR",
      }),
      context([regional]),
    );
    expect(audited.auditOutcome).toBe("pendente");
    expect(audited.audited).toEqual({ status: "pending" });
    expect(audited.status).toContain("nenhuma praça da tabela atende JOINVILLE / PR");
  });

  it("tabela só com praças fica pendente quando nenhuma atende a localidade", () => {
    const onlyRegions = { ...regional, commercial: {}, weight_bands: [] };
    const audited = auditCte(
      mapSilverCte({
        ...row,
        remetente_municipio: "JOINVILLE",
        remetente_uf: "PR",
        sg_uf_inicio: "PR",
      }),
      context([onlyRegions]),
    );
    expect(audited.auditOutcome).toBe("pendente");
    expect(audited.status).toContain("nenhuma praça da tabela atende JOINVILLE / PR");
  });

  it("cidade listada vence a região geral da UF", () => {
    const both = version({
      square_id: null,
      regions: [
        { square_id: "sq-sc", commercial: {}, weight_bands: [] },
        ...(regional.regions as unknown[]),
      ],
    });
    const found = findTableVersion(context([both]), "c1", "b1", "2026-11-20", {
      city: "Itajaí",
      state: "SC",
    });
    expect(found.match?.region?.squareId).toBe("sq-itajai");
    expect(found.match?.level).toBe(3);
  });
});

describe("Seleção da praça e da rota", () => {
  const values = (gris: number) => ({
    "FRETE VALOR (% SOBRE $ NF)": { value: 1, state: "provided" },
    "GRIS (% SOBRE $ NF)": { value: gris, state: "provided" },
    PEDÁGIO: { value: 5, state: "provided" },
  });
  const region = (squareId: string, gris = 1) => ({
    square_id: squareId,
    commercial: values(gris),
    weight_bands: [{ weight: 100, value: 60 }],
  });
  const place = (city: string, state = "SC") => ({ city, state });

  it("cidade cadastrada em praça específica usa os valores daquela praça", () => {
    const v = version({ square_id: null, regions: [region("sq-sc", 0.5), region("sq-itajai", 1)] });
    const found = findTableVersion(context([v]), "c1", "b1", "2026-11-20", place("ITAJAI"));
    expect(found.match?.region?.squareId).toBe("sq-itajai");
  });

  it("cidade fora da praça específica, mas na praça Geral da UF, usa a Geral", () => {
    const v = version({ square_id: null, regions: [region("sq-sc", 0.5), region("sq-itajai", 1)] });
    const found = findTableVersion(context([v]), "c1", "b1", "2026-11-20", place("JOINVILLE"));
    expect(found.match?.region?.squareId).toBe("sq-sc");
    expect(found.match?.level).toBe(2);
  });

  it("tabela sem praça atende qualquer localidade com os valores da tabela", () => {
    const found = findTableVersion(
      context([version({ square_id: null })]),
      "c1",
      "b1",
      "2026-11-20",
      place("Qualquer", "MG"),
    );
    expect(found.match?.version.id).toBe("v1");
    expect(found.match?.region).toBeUndefined();
  });

  it("cidade sem correspondência fica pendente", () => {
    const found = findTableVersion(
      context([version()]),
      "c1",
      "b1",
      "2026-11-20",
      place("Cuiabá", "MT"),
    );
    expect(found.reason).toContain("nenhuma praça da tabela atende Cuiabá / MT");
  });

  it("transportadoras diferentes com praças de cidades de mesmo nome não se misturam", () => {
    const ctx = context([
      version({ id: "c1-itajai", square_id: "sq-itajai" }),
      version({ id: "c2-itajai", carrier_id: "c2", square_id: "sq-c2-itajai" }),
    ]);
    ctx.squares.push({ id: "sq-c2-itajai", name: "Itajaí (outra)", state: "SC" });
    ctx.localities.push({ square_id: "sq-c2-itajai", name: "Itajaí" });
    expect(findTableVersion(ctx, "c1", "b1", "2026-11-20", place("Itajaí")).match?.version.id).toBe(
      "c1-itajai",
    );
    expect(findTableVersion(ctx, "c2", "b1", "2026-11-20", place("Itajaí")).match?.version.id).toBe(
      "c2-itajai",
    );
  });

  it("duas praças da tabela com a mesma cidade ficam pendentes, sem escolher", () => {
    const ctx = context([
      version({ square_id: null, regions: [region("sq-itajai"), region("sq-itajai-2")] }),
    ]);
    ctx.squares.push({ id: "sq-itajai-2", name: "Itajaí 2", state: "SC" });
    ctx.localities.push({ square_id: "sq-itajai-2", name: "ITAJAI" });
    const found = findTableVersion(ctx, "c1", "b1", "2026-11-20", place("Itajaí"));
    expect(found.match).toBeUndefined();
    expect(found.reason).toContain("mais de uma praça da tabela atende");
  });

  it("escolhe a versão cuja vigência cobre a data de emissão", () => {
    const ctx = context([
      version({ id: "antiga", valid_from: "2026-01-01", valid_until: "2026-10-31" }),
      version({ id: "nova", valid_from: "2026-11-01" }),
    ]);
    expect(findTableVersion(ctx, "c1", "b1", "2026-11-20", place("Itajaí")).match?.version.id).toBe(
      "nova",
    );
    expect(findTableVersion(ctx, "c1", "b1", "2026-10-15", place("Itajaí")).match?.version.id).toBe(
      "antiga",
    );
  });

  it("aponta praça com a cidade cadastrada em outra UF", () => {
    const ctx = context([version({ square_id: null, regions: [region("sq-sp")] })]);
    ctx.squares.push({ id: "sq-sp", name: "VELOSTER CAPITAL", state: "ES" });
    ctx.localities.push({ square_id: "sq-sp", name: "SAO PAULO" });
    const found = findTableVersion(ctx, "c1", "b1", "2026-11-20", place("São Paulo", "SP"));
    expect(found.reason).toContain("cadastrada com UF ES, mas o CT-e é de SP");
  });

  it("filial remetente tarifa pelo destino; filial só destinatária, pela origem", () => {
    const branches = [{ id: "b1", cnpj: BRANCH_CNPJ, name: "MG" }];
    const base = {
      originCity: "BELO HORIZONTE",
      originState: "MG",
      destinationCity: "ITAJAI",
      destinationState: "SC",
    };
    const saida = tariffRoute(
      { branches },
      { ...base, payerCnpj: BRANCH_CNPJ, senderCnpj: BRANCH_CNPJ, recipientCnpj: "1" },
    );
    expect(saida).toMatchObject({ place: { city: "ITAJAI", state: "SC" }, leg: "saída" });
    const entrada = tariffRoute(
      { branches },
      { ...base, payerCnpj: BRANCH_CNPJ, senderCnpj: "1", recipientCnpj: BRANCH_CNPJ },
    );
    expect(entrada).toMatchObject({
      place: { city: "BELO HORIZONTE", state: "MG" },
      leg: "entrada",
    });
  });

  it("transferência entre filiais: a tomadora define a filial e o sentido", () => {
    const branches = [
      { id: "b-es", cnpj: "07523452000105", name: "ES" },
      { id: "b-sc", cnpj: "07908936000164", name: "SC" },
    ];
    const route = tariffRoute(
      { branches },
      {
        payerCnpj: "07523452000105",
        senderCnpj: "07523452000105",
        recipientCnpj: "07908936000164",
        originCity: "CARIACICA",
        originState: "ES",
        destinationCity: "SAO JOSE",
        destinationState: "SC",
      },
    );
    expect(route.branch?.id).toBe("b-es");
    expect(route).toMatchObject({ place: { city: "SAO JOSE", state: "SC" }, leg: "saída" });
  });
});

describe("TDA e TDE na auditoria", () => {
  // Base: 68 (frete peso 50 + frete valor 10 + GRIS 3 + pedágio 5) — CT-e chega em Cariacica/ES.
  const withConfig = (
    extra: Record<string, unknown>,
    commercial: Record<string, unknown> = {},
    over: Partial<AuditVersion> = {},
  ) =>
    context([
      version({
        configuration: {
          ...(version().configuration as object),
          ...extra,
        } as AuditVersion["configuration"],
        commercial: {
          ...(version().commercial as object),
          ...commercial,
        } as AuditVersion["commercial"],
        ...over,
      }),
    ]);
  const audit = (ctx: AuditContext, over: Record<string, unknown> = {}) =>
    auditCte(mapSilverCte({ ...row, vl_total_prestacao_servico: "80.00", ...over }), ctx);

  it("TDA pela localidade de destino da lista da tabela", () => {
    const a = audit(
      withConfig({ tda_list: [{ locality: "Cariacica/ES", cep_from: "", cep_to: "", value: 12 }] }),
    );
    expect(a.audited).toEqual({ status: "informed", value: 80 });
    expect(a.calculationMemory).toContain("lista TDA da tabela (localidade Cariacica/ES)");
  });

  it("TDA por CEP exato e por faixa de CEP", () => {
    const list = [
      { locality: "", cep_from: "29150000", cep_to: "29150000", value: 4 },
      { locality: "", cep_from: "29100000", cep_to: "29149999", value: 9 },
    ];
    expect(audit(withConfig({ tda_list: list }), { destinatario_cep: "29150000" }).audited).toEqual(
      { status: "informed", value: 72 },
    );
    expect(audit(withConfig({ tda_list: list }), { destinatario_cep: "29120500" }).audited).toEqual(
      { status: "informed", value: 77 },
    );
  });

  it("lista TDA por CEP e CT-e sem CEP: fica pendente, sem presumir a cobrança", () => {
    const a = audit(
      withConfig({
        tda_list: [{ locality: "", cep_from: "29100000", cep_to: "29199999", value: 9 }],
      }),
    );
    expect(a.auditOutcome).toBe("pendente");
    expect(a.status).toContain("TDA: lista TDA por CEP e o CT-e não traz o CEP do destinatário");
  });

  it("TDE pelo CNPJ do destinatário; nome igual com CNPJ diferente não cobra", () => {
    const list = (cnpj: string) => ({ tde_list: [{ name: "REDE ANCORA ES", cnpj, value: 15 }] });
    expect(audit(withConfig(list(BRANCH_CNPJ))).audited).toEqual({ status: "informed", value: 83 });
    const other = audit(withConfig(list("11222333000181")));
    expect(other.audited).toEqual({ status: "informed", value: 68 });
    expect(other.calculationMemory).toContain("mesmo nome");
  });

  it("TDE pelo nome quando o CT-e não traz o CNPJ do destinatário", () => {
    // Saída da filial (tomadora e remetente) para um cliente sem CNPJ no CT-e; tabela sem praça.
    const a = audit(
      withConfig(
        { tde_list: [{ name: "Cliente Final", cnpj: "11222333000181", value: 15 }] },
        {},
        { square_id: null },
      ),
      {
        nr_cnpj_cpf_tomador: BRANCH_CNPJ,
        nr_cnpj_cpf_remetente: BRANCH_CNPJ,
        nr_cnpj_cpf_destinatario: "",
        nm_destinatario: "CLIENTE FINAL",
      },
    );
    expect(a.audited).toEqual({ status: "informed", value: 83 });
  });

  it("TRT: lista com valor cobra o valor; sem valor, TRT % e mínimo da Tabela Comercial", () => {
    // Frete peso 50: TRT 20% = 10; TRT mínimo 8 → 10.
    const trt = {
      TRT: { value: 20, state: "provided" },
      "TRT MÍNIMO": { value: 8, state: "provided" },
    };
    const at = (value: number | null) =>
      withConfig(
        { trt_list: [{ locality: "Cariacica/ES", cep_from: "", cep_to: "", value }] },
        trt,
      );
    const fixed = audit(at(25));
    expect(fixed.audited).toEqual({ status: "informed", value: 93 });
    expect(fixed.calculationMemory).toContain("lista TRT da tabela (localidade Cariacica/ES)");
    const rule = audit(at(null));
    expect(rule.audited).toEqual({ status: "informed", value: 78 });
    expect(rule.calculationMemory).toContain("TRT percentual e o TRT mínimo");
    // Mínimo maior que o percentual: vale o mínimo.
    const minimum = { ...trt, "TRT MÍNIMO": { value: 12, state: "provided" } };
    const withMin = audit(
      withConfig(
        { trt_list: [{ locality: "CARIACICA", cep_from: "", cep_to: "", value: null }] },
        minimum,
      ),
    );
    expect(withMin.audited).toEqual({ status: "informed", value: 80 });
  });

  it("TRT: fora da lista não cobra; sem lista segue sem TRT", () => {
    const trt = { TRT: { value: 20, state: "provided" } };
    const out = audit(
      withConfig(
        { trt_list: [{ locality: "Serra/ES", cep_from: "", cep_to: "", value: null }] },
        trt,
      ),
    );
    expect(out.audited).toEqual({ status: "informed", value: 68 });
    expect(out.calculationMemory).toContain("não está na lista TRT da tabela");
    expect(audit(withConfig({}, trt)).audited).toEqual({ status: "informed", value: 68 });
  });

  it("TRT pela faixa de CEP quando a linha não tem localidade", () => {
    const trt = { TRT: { value: 20, state: "provided" } };
    const list = {
      trt_list: [{ locality: "", cep_from: "29100000", cep_to: "29149999", value: null }],
    };
    expect(audit(withConfig(list, trt), { destinatario_cep: "29120500" }).audited).toEqual({
      status: "informed",
      value: 78,
    });
    expect(audit(withConfig(list, trt), { destinatario_cep: "29300000" }).audited).toEqual({
      status: "informed",
      value: 68,
    });
  });

  it("TDE/TDA em percentual sobre o frete base, com mínimo", () => {
    // Frete base 60 (peso 50 + valor 10): TDE 20% = 12, abaixo do mínimo 15 → 15.
    const pct = {
      "TDE (%)": { value: 20, state: "provided" },
      "TDE MÍNIMO": { value: 15, state: "provided" },
    };
    expect(audit(withConfig({}, pct)).audited).toEqual({ status: "informed", value: 83 });
    // Valor fixo 7 e 20% (12): vale o maior.
    const both = {
      TDE: { value: 7, state: "provided" },
      "TDE (%)": { value: 20, state: "provided" },
    };
    expect(audit(withConfig({}, both)).audited).toEqual({ status: "informed", value: 80 });
    // Só o mínimo, sem valor nem %: TDE não se aplica.
    const onlyMin = { "TDE MÍNIMO": { value: 15, state: "provided" } };
    expect(audit(withConfig({}, onlyMin)).audited).toEqual({ status: "informed", value: 68 });
  });

  it("lista TDA/TDE com valor em branco usa a regra da Tabela Comercial (% e mínimo)", () => {
    const tda = {
      "TDA (%)": { value: 10, state: "provided" },
      "TDA MÍNIMO": { value: 4, state: "provided" },
    };
    const a = audit(
      withConfig(
        { tda_list: [{ locality: "Cariacica/ES", cep_from: "", cep_to: "", value: null }] },
        tda,
      ),
    );
    expect(a.audited).toEqual({ status: "informed", value: 74 });
    expect(a.calculationMemory).toContain("sem valor próprio");
    // Destino fora da lista: não cobra, mesmo com % na Tabela Comercial.
    const out = audit(
      withConfig(
        { tda_list: [{ locality: "Serra/ES", cep_from: "", cep_to: "", value: null }] },
        tda,
      ),
    );
    expect(out.audited).toEqual({ status: "informed", value: 68 });
    const tde = audit(
      withConfig(
        { tde_list: [{ name: "REDE ANCORA ES", cnpj: BRANCH_CNPJ, value: null }] },
        { "TDE (%)": { value: 20, state: "provided" } },
      ),
    );
    expect(tde.audited).toEqual({ status: "informed", value: 80 });
  });

  it("sem lista, usa a regra da Tabela Comercial; com lista, nunca soma a genérica", () => {
    const generic = { TDE: { value: 7, state: "provided" }, TDA: { value: 3, state: "provided" } };
    expect(audit(withConfig({}, generic)).audited).toEqual({ status: "informed", value: 78 });
    // Lista TDE sem o destinatário: não cobra a TDE genérica (só a TDA genérica entra).
    const listed = audit(
      withConfig({ tde_list: [{ name: "X", cnpj: "11222333000181", value: 15 }] }, generic),
    );
    expect(listed.audited).toEqual({ status: "informed", value: 71 });
    // Lista TDA com a localidade: vale o valor da lista, não 3 + lista.
    const tdaList = audit(
      withConfig(
        { tda_list: [{ locality: "CARIACICA", cep_from: "", cep_to: "", value: 10 }] },
        generic,
      ),
    );
    expect(tdaList.audited).toEqual({ status: "informed", value: 85 });
  });
});

describe("Composição do frete base na decomposição", () => {
  const base = mapSilverCte(row);
  const audited = (record: ReturnType<typeof auditCte>) =>
    record.components.reduce(
      (t, c) => t + (c.audited.status === "informed" ? c.audited.value : 0),
      0,
    );

  it("maior entre peso e valor: o menor entra com zero e os componentes fecham o total", () => {
    const withConfig = (composicao: string, minimo?: number) =>
      context([
        version({
          configuration: { ...(version().configuration as object), composicao },
          commercial: {
            ...(version().commercial as object),
            ...(minimo ? { "FRETE MÍNIMO": { value: minimo, state: "provided" } } : {}),
          } as AuditVersion["commercial"],
        }),
      ]);
    for (const composicao of ["soma", "maior", "so_peso", "so_valor"]) {
      const a = auditCte(base, withConfig(composicao));
      expect(a.audited.status).toBe("informed");
      if (a.audited.status === "informed")
        expect(Math.round(audited(a) * 100) / 100).toBe(a.audited.value);
    }
    const maior = auditCte(base, withConfig("maior"));
    expect(maior.calculationMemory).toContain("Maior entre frete peso");
    expect(maior.calculationMemory).not.toContain("+ frete valor");
  });

  it("escolhe a parte certa em cada composição", () => {
    const r = { fretePeso: 50, freteValor: 80 };
    expect(freightBaseParts(r, "soma")).toMatchObject({ peso: 50, valor: 80 });
    expect(freightBaseParts(r, "maior")).toMatchObject({ peso: 0, valor: 80 });
    expect(freightBaseParts({ fretePeso: 90, freteValor: 80 }, "maior")).toMatchObject({
      peso: 90,
      valor: 0,
    });
    expect(freightBaseParts(r, "so_peso")).toMatchObject({ peso: 50, valor: 0 });
    expect(freightBaseParts(r, "so_valor")).toMatchObject({ peso: 0, valor: 80 });
  });
});
