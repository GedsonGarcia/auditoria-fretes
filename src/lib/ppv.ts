import type { CteRecord } from "@/components/audit/cte-detail-data";

/**
 * PPV — percentual máximo de frete sobre o preço de venda (valor da mercadoria no CT-e).
 *
 * Cadastrado em Configurações por filial e UF de destino, com vigência: cada alteração cria
 * um registro novo (o anterior fica no histórico) e o CT-e é avaliado pelo PPV vigente na
 * data de emissão. "Todas as UFs" (`dest_uf = "*"`) vale para os destinos sem PPV próprio.
 *
 * % de frete do CT-e = frete total do CT-e (com ICMS) ÷ valor da mercadoria × 100.
 * Na fatura, o total fica dentro quando a soma dos fretes não passa da soma do frete
 * permitido de cada CT-e (mercadoria × PPV dele). Assim uma fatura pode ter CT-es acima do
 * PPV e, no total, estar dentro.
 */

export const ALL_UFS = "*";

export type PpvRule = {
  id: string;
  branch_id: string;
  /** UF de destino (2 letras) ou "*" para todas. */
  dest_uf: string;
  /** PPV em % (ex.: 3.5 para 3,5%). */
  max_pct: number;
  /** Início da vigência (YYYY-MM-DD). */
  valid_from: string;
  notes?: string | undefined;
  created_at?: string | undefined;
};

export type PpvStatus = "dentro" | "acima" | "sem_ppv" | "sem_dados";

export type CtePpv = {
  status: PpvStatus;
  /** % de frete sobre a mercadoria (2 casas), quando há frete e mercadoria. */
  pct: number | null;
  /** PPV aplicado (%), quando cadastrado para a filial/UF na data. */
  limit: number | null;
  freight: number | null;
  merchandise: number | null;
  rule: PpvRule | null;
};

export type InvoicePpv = {
  status: PpvStatus;
  /** % de frete da fatura: soma dos fretes ÷ soma das mercadorias (CT-es avaliados). */
  pct: number | null;
  /** PPV da fatura: média dos PPVs ponderada pela mercadoria (frete permitido ÷ mercadoria). */
  limit: number | null;
  freight: number;
  allowed: number;
  merchandise: number;
  /** CT-es avaliados (com frete, mercadoria e PPV). */
  evaluated: number;
  /** CT-es acima do PPV. */
  above: number;
  /** CT-es sem PPV cadastrado ou sem frete/mercadoria (ficam fora do total). */
  skipped: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const informed = (a: CteRecord["freight"] | undefined) =>
  a?.status === "informed" && Number.isFinite(a.value) ? a.value : null;

/** Data de emissão do CT-e (YYYY-MM-DD). */
export function cteIssueDay(record: CteRecord): string | null {
  if (record.source?.issuedOn) return record.source.issuedOn;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(record.issuedAt ?? "");
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(record.issuedAt ?? "");
  return iso ? iso[0] : null;
}

/** Registro mais recente de cada filial + UF (o que vale hoje ou o próximo a valer). */
const newer = (a: PpvRule, b: PpvRule) =>
  a.valid_from !== b.valid_from
    ? a.valid_from > b.valid_from
    : (a.created_at ?? "") > (b.created_at ?? "");

/**
 * PPV vigente para a filial e a UF de destino na data: o da UF exata; sem ele, o de todas as
 * UFs. Entre os registros da mesma chave vale o de início mais recente até a data (e, no mesmo
 * início, o último cadastrado).
 */
export function ppvFor(
  rules: PpvRule[],
  branchId: string | null,
  destUf: string | null,
  day: string | null,
): PpvRule | null {
  if (!branchId || !day) return null;
  const uf = (destUf ?? "").trim().toUpperCase();
  const pick = (key: string) => {
    let best: PpvRule | null = null;
    for (const r of rules)
      if (r.branch_id === branchId && r.dest_uf === key && r.valid_from <= day)
        if (!best || newer(r, best)) best = r;
    return best;
  };
  return (uf ? pick(uf) : null) ?? pick(ALL_UFS);
}

export function ctePpv(
  record: CteRecord | null | undefined,
  branchId: string | null,
  rules: PpvRule[],
): CtePpv {
  const freight = record ? informed(record.freight) : null;
  const merchandise = record ? informed(record.merchandise) : null;
  const pct =
    freight !== null && merchandise !== null && merchandise > 0
      ? round2((freight / merchandise) * 100)
      : null;
  const rule = record
    ? ppvFor(rules, branchId, record.source?.destinationState ?? null, cteIssueDay(record))
    : null;
  const limit = rule ? rule.max_pct : null;
  const status: PpvStatus =
    pct === null ? "sem_dados" : limit === null ? "sem_ppv" : pct > limit ? "acima" : "dentro";
  return { status, pct, limit, freight, merchandise, rule };
}

/** Avaliação da fatura: total dos CT-es avaliados contra o frete permitido somado. */
export function invoicePpv(results: CtePpv[]): InvoicePpv {
  let freight = 0;
  let allowed = 0;
  let merchandise = 0;
  let evaluated = 0;
  let above = 0;
  for (const r of results) {
    if (r.pct === null || r.limit === null || r.freight === null || r.merchandise === null)
      continue;
    evaluated++;
    if (r.status === "acima") above++;
    freight += r.freight;
    merchandise += r.merchandise;
    allowed += (r.merchandise * r.limit) / 100;
  }
  const skipped = results.length - evaluated;
  if (!evaluated)
    return {
      status: results.some((r) => r.status === "sem_ppv") ? "sem_ppv" : "sem_dados",
      pct: null,
      limit: null,
      freight: 0,
      allowed: 0,
      merchandise: 0,
      evaluated,
      above,
      skipped,
    };
  const pct = round2((freight / merchandise) * 100);
  const limit = round2((allowed / merchandise) * 100);
  return {
    // Compara em centavos para não marcar "acima" por arredondamento.
    status: Math.round(freight * 100) > Math.round(allowed * 100) ? "acima" : "dentro",
    pct,
    limit,
    freight: round2(freight),
    allowed: round2(allowed),
    merchandise: round2(merchandise),
    evaluated,
    above,
    skipped,
  };
}

export const fmtPct = (n: number | null) =>
  n === null
    ? "—"
    : `${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/** Texto curto do PPV do CT-e (planilha da fatura e detalhe). */
export function ctePpvText(r: CtePpv): string {
  if (r.status === "sem_dados") return "Sem frete ou mercadoria";
  if (r.status === "sem_ppv") return `${fmtPct(r.pct)} · sem PPV cadastrado`;
  return `${fmtPct(r.pct)} de ${fmtPct(r.limit)} · ${r.status === "acima" ? "acima" : "dentro"}`;
}

/** Registros que valem hoje (um por filial + UF), para a lista de Configurações. */
export function currentPpvRules(rules: PpvRule[], today: string): PpvRule[] {
  const best = new Map<string, PpvRule>();
  for (const r of rules) {
    if (r.valid_from > today) continue;
    const key = `${r.branch_id}|${r.dest_uf}`;
    const old = best.get(key);
    if (!old || newer(r, old)) best.set(key, r);
  }
  return [...best.values()];
}

export const UFS = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
];

type PpvItem = { cte_key: string | null; branch_id: string | null };
type BranchLike = { id: string; cnpj: string };
const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");

/** Filial do CT-e: a do item da fatura; sem ela, a do CNPJ tomador/remetente/destinatário. */
export function ppvBranchOf(
  record: CteRecord,
  itemBranch: string | null,
  branches: BranchLike[],
): string | null {
  if (itemBranch) return itemBranch;
  const src = record.source;
  for (const cnpj of [src?.payerCnpj, src?.senderCnpj, src?.recipientCnpj]) {
    const d = digits(cnpj);
    const found = d ? branches.find((b) => digits(b.cnpj) === d) : undefined;
    if (found) return found.id;
  }
  return null;
}

/** PPV de cada CT-e importado da fatura (pela chave) e o resultado da fatura. */
export function invoiceItemsPpv(
  items: PpvItem[],
  byKey: Map<string, CteRecord> | null,
  rules: PpvRule[],
  branches: BranchLike[],
): { byKey: Map<string, CtePpv>; invoice: InvoicePpv } {
  const results = new Map<string, CtePpv>();
  for (const item of items) {
    const record = item.cte_key ? byKey?.get(item.cte_key) : undefined;
    if (!record || !item.cte_key) continue;
    results.set(item.cte_key, ctePpv(record, ppvBranchOf(record, item.branch_id, branches), rules));
  }
  return { byKey: results, invoice: invoicePpv([...results.values()]) };
}

/** Filtros de PPV da Auditoria de Faturas. */
export function matchesPpvFilter(result: InvoicePpv, filter: string) {
  if (filter === "ppv-acima") return result.status === "acima";
  if (filter === "ppv-cte-acima") return result.above > 0;
  if (filter === "ppv-dentro") return result.status === "dentro";
  return true;
}

export type CarrierPpv = InvoicePpv & { name: string };

/**
 * % de frete × PPV por transportadora, nos CT-es do filtro (soma dos fretes ÷ soma das
 * mercadorias contra o frete permitido somado, como na fatura). Só entram transportadoras com
 * ao menos um CT-e avaliado; ordem: mais acima do PPV primeiro.
 */
export function ppvByCarrier(
  records: CteRecord[],
  rules: PpvRule[],
  branches: BranchLike[],
): CarrierPpv[] {
  const groups = new Map<string, CtePpv[]>();
  for (const r of records) {
    const list = groups.get(r.carrier) ?? [];
    list.push(ctePpv(r, ppvBranchOf(r, null, branches), rules));
    groups.set(r.carrier, list);
  }
  return [...groups]
    .map(([name, list]) => ({ name, ...invoicePpv(list) }))
    .filter((c) => c.evaluated > 0)
    .sort((a, b) => b.pct! - b.limit! - (a.pct! - a.limit!) || a.name.localeCompare(b.name));
}
