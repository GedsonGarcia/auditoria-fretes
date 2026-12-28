import type {
  CteAuditOutcome,
  CteFinding,
  CteRecord,
  FreightAmount,
} from "@/components/audit/cte-detail-data";
import { CUBAGE_FIELD, readValue, simulate } from "./freight-rules";
import { GENERAL_LOCALITY, normalizeLocality } from "./square-localities";
import { currentVersions, versionNumber, versionToForm, type VersionLike } from "./table-versions";
import { describeWeightGap } from "./cte-mapping";
import { regionsFromVersion, type RegionForm } from "./table-regions";
import { feeListsFromConfig, matchTda, matchTde, matchTrt, type FeeMatch } from "./fee-lists";
import { describeCorrection, type FeeOverride } from "./cte-correction";

/** Diferença até a qual o frete cobrado é considerado igual ao da tabela (arredondamento). */
export const AUDIT_TOLERANCE = 0.01;

export type AuditVersion = VersionLike & {
  branch_id: string;
  square_id: string | null;
  valid_from: string;
  valid_until: string | null;
  /** Valores por região (praça) dentro da mesma tabela. */
  regions?: unknown;
};
export type AuditContext = {
  carriers: { id: string; cnpj: string; legal_name: string; display_name: string }[];
  branches: { id: string; cnpj: string; name: string }[];
  squares: { id: string; name: string; state: string }[];
  localities: { square_id: string; name: string }[];
  versions: AuditVersion[];
};

const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");
// Formatadores reutilizados: toLocaleString cria um formatador novo a cada chamada.
const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const KG = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = (n: number) => BRL.format(n);
const kg = (n: number) => `${KG.format(n)} kg`;
const dateBr = (iso: string) => iso.split("-").reverse().join("/");

/** Nomes com que os componentes aparecem nos CT-es, para comparar lado a lado. */
const COMPONENT_ALIASES: Record<string, string[]> = {
  frete_peso: ["FRETE PESO", "VALOR PESO", "PESO"],
  frete_valor: ["FRETE VALOR"],
  gris: ["GRIS", "VALOR GRIS", "GRIS/ADEME"],
  ad_valorem: ["AD VALOREM", "ADVALOREM", "AD. VALOREN", "ADV"],
  pedagio: ["PEDAGIO", "VALOR PEDAGIO"],
  despacho: ["DESPACHO", "VALOR DESPACHO", "COLETA"],
  sec_cat: ["SEC/CAT", "SECCAT", "VALOR SEC CAT", "CAT"],
  tas: ["TAS"],
  tde: ["TDE", "VALOR TDE", "ENTREGA (TDE)"],
  tda: ["TDA"],
  trt: ["TRT"],
  emex: ["EMEX"],
  trf: ["TRF"],
  tac: ["TAC", "ADICIONAL DE FRETE", "ADICIONAL FRETE", "TAXA ADICIONAL"],
};
export const aliasKey = (name: string) => {
  const n = normalizeLocality(name).toUpperCase();
  return Object.entries(COMPONENT_ALIASES).find(([, names]) => names.includes(n))?.[0];
};

/** Linha da memória de cálculo para TDA/TDE (lista específica ou regra comercial). */
function feeNote(
  name: string,
  m: FeeMatch | "rule" | null,
  lines: { key: string }[],
): string | null {
  const charged = lines.some((l) => l.key === name.toLowerCase());
  if (m === "rule")
    return charged
      ? `${name}: destino na lista ${name} sem valor próprio; usada a ${name} da Tabela Comercial (valor, % e mínimo).`
      : `${name}: destino na lista ${name} sem valor próprio, mas a Tabela Comercial não tem valor nem percentual de ${name} — não cobrada.`;
  if (m?.kind === "none") return `${name} não cobrada: ${m.detail}.`;
  if (m) return null; // cobrada pela lista: aparece nas linhas acima
  return charged
    ? null
    : `${name}: sem lista específica na tabela e sem valor na Tabela Comercial — não cobrada.`;
}

/** Linha da memória de cálculo para TRT (só cobrada onde a lista da tabela indica). */
function trtNote(m: FeeMatch | "rule" | null, lines: { key: string }[]): string | null {
  const charged = lines.some((l) => l.key === "trt");
  if (m === null)
    return charged ? null : "TRT não aplicada: a tabela não tem lista TRT (localidades ou CEPs).";
  if (m === "rule")
    return charged
      ? "TRT: destino na lista TRT sem valor próprio; usado o TRT percentual e o TRT mínimo da Tabela Comercial."
      : "TRT: destino na lista TRT sem valor próprio, mas a Tabela Comercial não tem TRT percentual nem TRT mínimo — não cobrada.";
  if (m.kind === "none") return `TRT não cobrada: ${m.detail}.`;
  return null; // cobrada com o valor da lista: aparece nas linhas acima
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Frete peso e frete valor que de fato entram no frete, conforme a composição da tabela:
 * soma dos dois, o maior deles, só o peso ou só o valor. O que não entra fica com zero.
 */
export function freightBaseParts(
  result: { fretePeso: number; freteValor: number },
  composicao: "soma" | "maior" | "so_peso" | "so_valor",
): { peso: number; valor: number; text: string } {
  const p = result.fretePeso;
  const v = result.freteValor;
  switch (composicao) {
    case "soma":
      return {
        peso: p,
        valor: v,
        text: `Frete peso ${brl(p)} + frete valor ${brl(v)} = ${brl(p + v)}.`,
      };
    case "maior":
      return p >= v
        ? {
            peso: p,
            valor: 0,
            text: `Maior entre frete peso ${brl(p)} e frete valor ${brl(v)}: vale o frete peso (o frete valor não entra).`,
          }
        : {
            peso: 0,
            valor: v,
            text: `Maior entre frete peso ${brl(p)} e frete valor ${brl(v)}: vale o frete valor (o frete peso não entra).`,
          };
    case "so_peso":
      return {
        peso: p,
        valor: 0,
        text: `Só frete peso: ${brl(p)} (a tabela não cobra frete valor).`,
      };
    case "so_valor":
      return {
        peso: 0,
        valor: v,
        text: `Só frete valor: ${brl(v)} (a tabela não cobra frete peso).`,
      };
  }
}

function pending(record: CteRecord, reason: string): CteRecord {
  return {
    ...record,
    audited: { status: "pending" },
    auditOutcome: "pendente",
    auditPreliminary: false,
    status: `Pendente: ${reason}`,
    calculationMemory: `Auditoria não calculada: ${reason}. Nenhum valor foi estimado.`,
  };
}

type Square = AuditContext["squares"][number];

/**
 * Índices do contexto, montados uma vez por lista. Os cadastros vêm do cache do React Query
 * (as listas só mudam quando os dados são relidos), então a auditoria de milhares de CT-es
 * não relê nem normaliza localidades, regiões, regras e listas TDA/TDE/TRT a cada CT-e.
 */
function cached<K extends object, V>(cache: WeakMap<K, V>, key: K, make: () => V): V {
  let value = cache.get(key);
  if (value === undefined) {
    value = make();
    cache.set(key, value);
  }
  return value;
}
type PlaceIndex = Map<string, { names: Set<string>; general: boolean }>;
const placeCache = new WeakMap<AuditContext["localities"], PlaceIndex>();
const squareCache = new WeakMap<AuditContext["squares"], Map<string, Square>>();
const currentCache = new WeakMap<AuditVersion[], AuditVersion[]>();
const regionCache = new WeakMap<AuditVersion, RegionForm[]>();
const formCache = new WeakMap<AuditVersion, ReturnType<typeof versionToForm>>();
const listCache = new WeakMap<AuditVersion, ReturnType<typeof feeListsFromConfig>>();

const placesOf = (ctx: AuditContext) =>
  cached(placeCache, ctx.localities, () => {
    const index: PlaceIndex = new Map();
    for (const l of ctx.localities) {
      let entry = index.get(l.square_id);
      if (!entry) index.set(l.square_id, (entry = { names: new Set(), general: false }));
      entry.names.add(normalizeLocality(l.name));
      if (l.name === GENERAL_LOCALITY) entry.general = true;
    }
    return index;
  });
const squaresOf = (ctx: AuditContext) =>
  cached(squareCache, ctx.squares, () => new Map(ctx.squares.map((s) => [s.id, s])));
const currentOf = (ctx: AuditContext) =>
  cached(currentCache, ctx.versions, () => currentVersions(ctx.versions));
/** Regiões da versão (somente leitura: o resultado é compartilhado entre os CT-es). */
const regionsOf = (version: AuditVersion) =>
  cached(regionCache, version, () => regionsFromVersion(version));
const formOf = (version: AuditVersion) => cached(formCache, version, () => versionToForm(version));
const listsOf = (version: AuditVersion) =>
  cached(listCache, version, () => feeListsFromConfig(version.configuration));
type Match = {
  version: AuditVersion;
  level: number;
  square?: Square | undefined;
  region?: RegionForm | undefined;
};

/** Quanto a praça atende a localidade: 3 = cidade listada, 2 = praça "Geral" da UF. */
function squareLevel(
  ctx: AuditContext,
  squareId: string,
  city: string,
  state: string,
): { level: number; square: Square } | null {
  const square = squaresOf(ctx).get(squareId);
  if (!square || square.state.trim().toUpperCase() !== state) return null;
  const place = placesOf(ctx).get(square.id);
  if (!place) return null;
  if (city && place.names.has(city)) return { level: 3, square };
  if (place.general) return { level: 2, square };
  return null;
}

/**
 * Tabela vigente para o CT-e: mesma transportadora e filial, vigência cobrindo a data de
 * emissão, e praça da outra ponta da rota (localidade exata > praça "Geral" da UF >
 * tabela sem praça). Dentro da tabela, a região (praça) que atende a localidade define os
 * valores; sem região, valem os valores padrão da tabela. Empate fica pendente, sem escolher.
 */
export function findTableVersion(
  ctx: AuditContext,
  carrierId: string,
  branchId: string,
  issuedOn: string,
  place: { city: string; state: string },
): { match?: Match; reason?: string } {
  const candidates = currentOf(ctx).filter(
    (v) =>
      v.carrier_id === carrierId &&
      v.branch_id === branchId &&
      v.valid_from <= issuedOn &&
      (!v.valid_until || v.valid_until >= issuedOn),
  );
  if (!candidates.length) return { reason: "sem tabela vigente para a transportadora e filial" };
  const city = normalizeLocality(place.city);
  const state = place.state.trim().toUpperCase();
  const matches: Match[] = [];
  for (const version of candidates) {
    const regions = regionsOf(version);
    if (regions.length) {
      // Tabela com valores por praça: só vale para as cidades das praças. Fora delas não
      // usa os valores gerais (eles não substituem uma praça cadastrada).
      const hits = regions.flatMap((region) => {
        const hit = squareLevel(ctx, region.squareId, city, state);
        return hit ? [{ version, level: hit.level, square: hit.square, region }] : [];
      });
      const top = Math.max(0, ...hits.map((m) => m.level));
      const best = hits.filter((m) => m.level === top);
      if (best.length > 1)
        return {
          reason: `mais de uma praça da tabela atende ${place.city || "?"} / ${state || "?"} (${best.map((m) => m.square.name).join(", ")})`,
        };
      if (best[0]) matches.push(best[0]);
      continue;
    }
    const base = version.square_id ? squareLevel(ctx, version.square_id, city, state) : null;
    if (version.square_id && !base) continue;
    matches.push({ version, level: base?.level ?? 1, square: base?.square });
  }
  if (!matches.length) {
    // Cidade cadastrada numa praça da tabela, mas com outra UF: aponta o cadastro a corrigir.
    const wrongUf = ctx.squares.find(
      (sq) =>
        sq.state.trim().toUpperCase() !== state &&
        candidates.some(
          (v) => v.square_id === sq.id || regionsOf(v).some((r) => r.squareId === sq.id),
        ) &&
        Boolean(placesOf(ctx).get(sq.id)?.names.has(city)),
    );
    return {
      reason: wrongUf
        ? `${place.city} está na praça ${wrongUf.name}, cadastrada com UF ${wrongUf.state}, mas o CT-e é de ${state || "?"} (corrija a UF da praça)`
        : `nenhuma praça da tabela atende ${place.city || "?"} / ${state || "?"}`,
    };
  }
  const best = Math.max(...matches.map((m) => m.level));
  const top = matches.filter((m) => m.level === best);
  if (top.length > 1) return { reason: "mais de uma tabela aplicável ao CT-e" };
  return { match: top[0]! };
}

type RouteSource = Pick<
  NonNullable<CteRecord["source"]>,
  | "payerCnpj"
  | "senderCnpj"
  | "recipientCnpj"
  | "originCity"
  | "originState"
  | "destinationCity"
  | "destinationState"
>;

/**
 * Filial e localidade tarifada do CT-e. A filial é a tomadora (quem paga o frete) quando é
 * da Rede ANCORA; senão, a remetente ou a destinatária. A localidade é a outra ponta da
 * rota no sentido da operação: saindo da filial (ela é a remetente), o destino da entrega;
 * chegando na filial (ela é só a destinatária), a origem onde a transportadora coleta.
 */
export function tariffRoute(
  ctx: Pick<AuditContext, "branches">,
  src: RouteSource,
): {
  branch?: AuditContext["branches"][number] | undefined;
  place: { city: string; state: string };
  leg: "saída" | "entrada";
} {
  const find = (cnpj: string | undefined) =>
    digits(cnpj) ? ctx.branches.find((b) => digits(b.cnpj) === digits(cnpj)) : undefined;
  const payer = find(src.payerCnpj);
  const sender = find(src.senderCnpj);
  const recipient = find(src.recipientCnpj);
  const branch = payer ?? sender ?? recipient;
  const destination = { city: src.destinationCity ?? "", state: src.destinationState ?? "" };
  const origin = { city: src.originCity ?? "", state: src.originState ?? "" };
  const inbound = Boolean(branch) && branch === recipient && branch !== sender;
  return { branch, place: inbound ? origin : destination, leg: inbound ? "entrada" : "saída" };
}

/**
 * Audita um CT-e com a tabela comercial cadastrada (motor `simulate`).
 * Só calcula com dados reais: peso do CT-e (base de cálculo quando maior que o real, ou o
 * único informado) ou soma do peso bruto de todas as NF-es,
 * valor da mercadoria e uma única tabela vigente. Sem isso, fica pendente com o motivo.
 * TDA, TDE e TRT seguem as listas da tabela (TDA e TDE sem lista: regra da Tabela Comercial;
 * TRT sem lista: não cobrada). EMEX e TRF não são aplicadas: a origem não informa se o
 * destino as exige.
 */
export function auditCte(record: CteRecord, ctx: AuditContext): CteRecord {
  const src = record.source;
  if (!src) return record;
  if (record.freight.status !== "informed") return pending(record, "frete do CT-e não informado");
  if (record.merchandise.status !== "informed")
    return pending(record, "valor da mercadoria não informado");
  if (!src.realWeightKg) return pending(record, describeWeightGap(src.nfWeight));
  if (!src.issuedOn) return pending(record, "data de emissão não informada");

  const carrier = ctx.carriers.find((c) => digits(c.cnpj) === digits(src.carrierCnpj));
  if (!carrier) return pending(record, `transportadora não cadastrada (CNPJ ${src.carrierCnpj})`);

  const { branch, place, leg } = tariffRoute(ctx, src);
  if (!branch) return pending(record, "filial Rede ANCORA não identificada no CT-e");

  const found = findTableVersion(ctx, carrier.id, branch.id, src.issuedOn, place);
  if (!found.match) return pending(record, found.reason ?? "tabela não identificada");
  const { version, square, region } = found.match;
  // Cópia rasa: o formulário em cache é compartilhado entre os CT-es da mesma tabela.
  const form = { ...formOf(version) };
  if (region) {
    form.values = region.values;
    form.bands = region.bands;
  }
  // TDA (destino da entrega) e TDE (destinatário): lista específica da tabela, se houver;
  // senão, a regra da Tabela Comercial. Sem dado para a lista, a auditoria fica pendente.
  const lists = listsOf(version);
  // Correção de dados pode forçar a taxa: "aplica" cobra pela lista (se houver valor) ou pela
  // regra; "nao_aplica" não cobra.
  const forced = (
    m: FeeMatch | "rule" | null,
    o: FeeOverride | undefined,
  ): FeeMatch | "rule" | null =>
    o === "nao_aplica"
      ? { kind: "none", detail: "não cobrada por correção de dados" }
      : o === "aplica"
        ? m && m !== "rule" && m.kind === "charge"
          ? m
          : "rule"
        : m;
  const ov = src.feeOverrides ?? {};
  const tda0: FeeMatch | "rule" | null = lists.tda.length
    ? matchTda(lists.tda, {
        city: src.destinationCity ?? "",
        state: src.destinationState ?? "",
        cep: src.recipientCep ?? null,
      })
    : null;
  const tda = forced(tda0, ov.tda);
  const tde = forced(
    lists.tde.length
      ? matchTde(lists.tde, { cnpj: src.recipientCnpj, name: record.recipient })
      : null,
    ov.tde,
  );
  // TRT só onde a lista da tabela indica (localidade ou faixa de CEP do destino): com valor,
  // cobra o valor; sem valor, TRT percentual e TRT mínimo da Tabela Comercial.
  const trt = forced(
    lists.trt.length
      ? matchTrt(lists.trt, {
          city: src.destinationCity ?? "",
          state: src.destinationState ?? "",
          cep: src.recipientCep ?? null,
        })
      : null,
    ov.trt,
  );
  if (tda !== null && tda !== "rule" && tda.kind === "pending")
    return pending(record, `TDA: ${tda.reason}`);
  if (trt !== null && trt !== "rule" && trt.kind === "pending")
    return pending(record, `TRT: ${trt.reason}`);
  if (tde !== null && tde !== "rule" && tde.kind === "pending")
    return pending(record, `TDE: ${tde.reason}`);
  const decision = (m: FeeMatch | "rule" | null) =>
    !m || m === "rule"
      ? ("rule" as const)
      : m.kind === "charge"
        ? { value: m.value, detail: m.detail }
        : ("skip" as const);
  const icmsInside = form.config.icms === "por_dentro";
  if (icmsInside && (src.icmsRate == null || src.icmsRate >= 100))
    return pending(record, "tabela com ICMS por dentro e o CT-e não informa a alíquota de ICMS");

  const cubageFactor = readValue(form.values, CUBAGE_FIELD);
  const needsCubage = form.config.peso === "taxado" && cubageFactor !== null && cubageFactor > 0;
  // Sem m³, usa o peso cubado que a transportadora informa no CT-e (equivale a m³ × fator).
  const cubedFromCte = needsCubage && src.cubicMeters == null && (src.cubedWeightKg ?? 0) > 0;
  const missingCubage = needsCubage && src.cubicMeters == null && !cubedFromCte;
  const m3 = cubedFromCte ? src.cubedWeightKg! / cubageFactor! : (src.cubicMeters ?? 0);
  const result = simulate(
    {
      nf: record.merchandise.value,
      pesoReal: src.realWeightKg,
      m3,
      condicionais: false,
      aliquotaIcms: icmsInside ? (src.icmsRate ?? 0) : 0,
      conditional: {
        tda: decision(tda),
        tde: decision(tde),
        // Sem lista, a TRT segue a regra de cálculo como antes (condicional: não cobrada).
        ...(trt === null ? {} : { trt: trt === "rule" ? ("rule" as const) : decision(trt) }),
      },
    },
    form.values,
    form.bands,
    form.rules,
    form.config,
  );

  const audited: FreightAmount = { status: "informed", value: result.total };
  const charged = record.freight.value;
  const diff = Math.round((charged - result.total) * 100) / 100;
  const outcome: CteAuditOutcome =
    Math.abs(diff) <= AUDIT_TOLERANCE ? "conforme" : diff > 0 ? "acima" : "abaixo";
  const preliminary = src.realWeightSource === "nfe" || missingCubage;

  // Frete peso e frete valor entram na decomposição como a tabela manda compor o frete
  // (soma, maior ou só um deles); frete mínimo e ICMS por dentro viram linhas próprias,
  // para a soma dos componentes auditados fechar com o total.
  const base = freightBaseParts(result, form.config.composicao);
  const linesTotal = result.lines.reduce((t, l) => t + l.value, 0);
  const minimumAdjust = round2(
    result.total - base.peso - base.valor - linesTotal - (icmsInside ? result.icms : 0),
  );
  const auditedByKey = new Map<string, { label: string; value: number }>([
    ["frete_peso", { label: "Frete Peso", value: base.peso }],
    ["frete_valor", { label: "Frete Valor", value: base.valor }],
    ...result.lines.map((l) => [l.key, { label: l.label, value: l.value }] as const),
    // Taxa retirada por "não cobrar quando": auditada como zero (o transportador não deve cobrá-la).
    ...result.skipped.map((l) => [l.key, { label: l.label, value: 0 }] as const),
    ...(result.minimoAplicado && minimumAdjust > 0
      ? [["frete_minimo", { label: "Frete mínimo (ajuste)", value: minimumAdjust }] as const]
      : []),
    ...(icmsInside && result.icms > 0
      ? [["icms", { label: "ICMS (por dentro)", value: result.icms }] as const]
      : []),
  ]);
  const used = new Set<string>();
  const components: CteRecord["components"] = record.components.map((c) => {
    const key = aliasKey(c.name);
    const hit = key ? auditedByKey.get(key) : undefined;
    if (key && hit) used.add(key);
    return {
      ...c,
      audited: hit ? { status: "informed", value: hit.value } : { status: "not-applicable" },
    };
  });
  for (const [key, line] of auditedByKey) {
    if (used.has(key) || line.value === 0) continue;
    components.push({
      name: line.label,
      carrier: record.components.length ? { status: "not-applicable" } : { status: "missing" },
      audited: { status: "informed", value: line.value },
    });
  }

  const cteReal = src.cteWeights?.realKg ?? null;
  const cteBase = src.cteWeights?.baseKg ?? null;
  const weightNote =
    src.realWeightSource === "nfe"
      ? `Peso real: ${kg(src.realWeightKg)} (soma do peso bruto das ${src.nfWeight?.total ?? ""} NF-e(s); o CT-e não traz o peso).`
      : cteReal !== null && cteBase !== null
        ? `Peso real do CT-e ${kg(cteReal)} e peso base de cálculo ${kg(cteBase)}: usado ${src.realWeightSource === "cte-base" ? "o peso base de cálculo, por ser maior" : "o peso real"} (${kg(src.realWeightKg)}).`
        : src.realWeightSource === "cte-base"
          ? `Peso base de cálculo do CT-e: ${kg(src.realWeightKg)} (o CT-e não traz o peso real).`
          : `Peso real do CT-e: ${kg(src.realWeightKg)} (o CT-e não traz o peso base de cálculo).`;
  const memory = [
    record.correction
      ? `Dados corrigidos (${record.correction.created_by_email ?? "usuário"}): ${describeCorrection(record.correction).join("; ")}. Justificativa: ${record.correction.reason}`
      : null,
    weightNote,
    needsCubage
      ? missingCubage
        ? `Cubagem não informada na origem: peso cubado não considerado (fator ${cubageFactor}).`
        : cubedFromCte
          ? `Peso cubado: ${kg(result.pesoCubado)} (informado no CT-e).`
          : `Peso cubado: ${kg(result.pesoCubado)} (fator ${cubageFactor}).`
      : null,
    `Peso considerado: ${kg(result.pesoConsiderado)}. Valor da mercadoria: ${brl(record.merchandise.value)}.`,
    base.text,
    result.minimoAplicado
      ? `Frete mínimo aplicado: ${brl(minimumAdjust)} somados para chegar ao mínimo da tabela.`
      : null,
    ...result.lines.map((l) => `${l.label}: ${brl(l.value)} — ${l.detail}.`),
    ...result.skipped.map(
      (l) => `${l.label} não cobrado (seria ${brl(l.value)}): taxa ${l.reason}.`,
    ),
    icmsInside
      ? `ICMS por dentro: ${brl(result.icms)} (alíquota de ${String(src.icmsRate).replace(".", ",")}% informada no CT-e, sobre ${brl(result.subtotal)}).`
      : null,
    `Rota: ${leg === "entrada" ? "entrada na filial, praça pela origem" : "saída da filial, praça pelo destino"} (${place.city || "?"} / ${place.state || "?"}).`,
    feeNote("TDA", tda, result.lines),
    feeNote("TDE", tde, result.lines),
    trtNote(trt, result.lines),
    "Taxas condicionais EMEX e TRF não aplicadas: a origem não informa se o destino as exige.",
    `Total pela tabela: ${brl(result.total)}. Cobrado no CT-e: ${brl(charged)}. Diferença: ${brl(diff)}.`,
    preliminary ? "Resultado preliminar: confira o peso taxado e a cubagem no DACTE." : null,
  ]
    .filter(Boolean)
    .join("\n");

  const placeLabel = square
    ? `${region ? "região" : "praça"} ${square.name} · ${square.state}`
    : regionsOf(version).length
      ? "valores padrão (fora das regiões)"
      : "todas as praças";
  const validity = `${dateBr(version.valid_from)} a ${version.valid_until ? dateBr(version.valid_until) : "sem término"}`;
  const statusText = {
    conforme: "Conforme a tabela",
    acima: `Cobrado ${brl(diff)} acima da tabela`,
    abaixo: `Cobrado ${brl(-diff)} abaixo da tabela`,
    pendente: "",
  }[outcome];

  // Valor mínimo de mercadoria por embarque da tabela (configuração da versão).
  const config = version.configuration;
  const minGoods =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>)["min_goods"]
      : null;
  const findings: CteFinding[] =
    typeof minGoods === "number" && minGoods > 0 && record.merchandise.value < minGoods - 0.005
      ? [
          {
            type: "min_goods",
            text: `Mercadoria de ${brl(record.merchandise.value)} abaixo do mínimo de embarque da tabela (${brl(minGoods)}).`,
          },
        ]
      : [];

  return {
    ...record,
    audited,
    components,
    ...(findings.length ? { findings } : {}),
    auditOutcome: outcome,
    auditPreliminary: preliminary,
    auditWeightKg: result.pesoConsiderado,
    status: preliminary ? `${statusText} (preliminar)` : statusText,
    tableVersion: `Tabela ${carrier.display_name || carrier.legal_name} · ${branch.name} · ${placeLabel} · v${versionNumber(ctx.versions, version.id)} · vigência ${validity}`,
    calculationMemory: memory,
  };
}
