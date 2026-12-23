import type { CteFinding, CteRecord } from "@/components/audit/cte-detail-data";
import { auditCte, type AuditContext } from "./cte-audit";

/**
 * Verificações da auditoria inteligente que comparam CT-es entre si (não dependem da tabela):
 *
 * - Cobrança duplicada: a mesma NF-e (chave de 44 dígitos) aparece em mais de um CT-e da
 *   mesma transportadora.
 * - Possível agrupamento: CT-es da mesma transportadora, do mesmo remetente para o mesmo
 *   destinatário, emitidos no mesmo dia. As NF-es expedidas juntas deveriam ter ido num único
 *   CT-e (um frete só, com frete mínimo e taxas por CT-e cobrados uma vez). A chave da NF-e
 *   só traz ano e mês, então o dia da expedição é o da emissão do CT-e.
 *
 * Só aponta o indício: complemento, reentrega, devolução ou coletas em horários diferentes
 * podem explicar o caso, e quem audita confirma no DACTE.
 */

const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Número da NF-e a partir da chave (posições 26 a 34), sem zeros à esquerda. */
export function nfNumberFromKey(key: string): string {
  const d = digits(key);
  return d.length === 44 ? String(Number(d.slice(25, 34))) : d;
}

const list = (items: string[], max = 6) =>
  items.length <= max
    ? items.join(", ")
    : `${items.slice(0, max).join(", ")} e mais ${items.length - max}`;

const byNumber = (a: CteRecord, b: CteRecord) =>
  (Number(digits(a.number)) || 0) - (Number(digits(b.number)) || 0);

const sumOrNull = (values: (number | null | undefined)[]) =>
  values.every((v) => typeof v === "number" && Number.isFinite(v))
    ? (values as number[]).reduce((t, v) => t + v, 0)
    : null;

export type GroupedFreight =
  | { ok: true; grouped: number; separate: number; difference: number }
  | { ok: false; reason: string; separate: number };

/**
 * Frete que a tabela daria se os CT-es do grupo tivessem ido num único CT-e: mesma rota e data,
 * com a soma da mercadoria, do peso e da cubagem. `separate` é o frete cobrado nos CT-es
 * separados e `difference` = separado − agrupado (positivo = quanto se pagou a mais).
 */
export function groupedFreight(group: CteRecord[], ctx: AuditContext): GroupedFreight {
  const separate =
    Math.round(
      group.reduce((t, r) => t + (r.freight.status === "informed" ? r.freight.value : 0), 0) * 100,
    ) / 100;
  const first = group[0];
  if (!first?.source) return { ok: false, reason: "CT-e sem dados do XML", separate };
  const merchandise = sumOrNull(
    group.map((r) => (r.merchandise.status === "informed" ? r.merchandise.value : null)),
  );
  if (merchandise === null)
    return { ok: false, reason: "falta o valor da mercadoria em algum CT-e", separate };
  const weight = sumOrNull(group.map((r) => r.source?.realWeightKg));
  if (weight === null) return { ok: false, reason: "falta o peso em algum CT-e", separate };
  const m3 = sumOrNull(group.map((r) => r.source?.cubicMeters));
  const cubed = sumOrNull(group.map((r) => r.source?.cubedWeightKg));
  const merged: CteRecord = {
    ...first,
    key: `agrupado:${first.key}`,
    findings: [],
    freight: { status: "informed", value: separate },
    merchandise: { status: "informed", value: merchandise },
    source: {
      ...first.source,
      invoiceKeys: [...new Set(group.flatMap((r) => r.source?.invoiceKeys ?? []))],
      realWeightKg: weight,
      realWeightSource: "cte",
      cteWeights: { realKg: weight, baseKg: null },
      cubicMeters: m3,
      cubedWeightKg: cubed,
      nfWeight: null,
    },
  };
  const result = auditCte(merged, ctx);
  if (result.audited.status !== "informed")
    return {
      ok: false,
      reason: (result.status || "auditoria pendente").replace(/^Pendente:\s*/, ""),
      separate,
    };
  const grouped = result.audited.value;
  return { ok: true, grouped, separate, difference: Math.round((separate - grouped) * 100) / 100 };
}

/**
 * Devolve os achados entre CT-es, por chave do CT-e. Com o contexto da auditoria (tabelas),
 * calcula também o frete agrupado dos CT-es que poderiam ter ido juntos.
 */
export function crossCteFindings(
  records: CteRecord[],
  ctx?: AuditContext,
): Map<string, CteFinding[]> {
  const out = new Map<string, CteFinding[]>();
  const add = (key: string, f: CteFinding) => out.set(key, [...(out.get(key) ?? []), f]);
  // Um mesmo CT-e pode vir repetido na lista (ex.: em duas faturas): conta uma vez.
  const unique = [...new Map(records.map((r) => [r.key, r])).values()].filter((r) => r.source);

  // 1) Mesma NF-e em mais de um CT-e da mesma transportadora.
  const byNf = new Map<string, CteRecord[]>();
  for (const r of unique) {
    const carrier = digits(r.source!.carrierCnpj);
    for (const nf of new Set(r.source!.invoiceKeys.map(digits).filter((k) => k.length === 44))) {
      const k = `${carrier}|${nf}`;
      byNf.set(k, [...(byNf.get(k) ?? []), r]);
    }
  }
  const shared = new Map<string, { others: Set<string>; nfs: Set<string> }>();
  for (const [k, ctes] of byNf) {
    if (ctes.length < 2) continue;
    const nf = nfNumberFromKey(k.split("|")[1]!);
    for (const r of ctes) {
      const entry = shared.get(r.key) ?? { others: new Set(), nfs: new Set() };
      for (const o of ctes) if (o.key !== r.key) entry.others.add(o.number);
      entry.nfs.add(nf);
      shared.set(r.key, entry);
    }
  }
  for (const [key, { others, nfs }] of shared) {
    const related = [...others].sort((a, b) => Number(a) - Number(b));
    const nfList = [...nfs].sort((a, b) => Number(a) - Number(b));
    add(key, {
      type: "duplicate_nf",
      text: `${nfList.length === 1 ? "NF-e" : "NF-es"} ${list(nfList)} também ${related.length === 1 ? "cobrada" : "cobradas"} no CT-e ${list(related)} da mesma transportadora: possível cobrança duplicada.`,
      related,
    });
  }

  // 2) Mesmo dia, mesma transportadora, mesmo remetente e mesmo destinatário em CT-es separados.
  const groups = new Map<string, CteRecord[]>();
  for (const r of unique) {
    const s = r.source!;
    const recipient = digits(s.recipientCnpj) || r.recipient.trim().toUpperCase();
    const sender = digits(s.senderCnpj) || s.sender.trim().toUpperCase();
    if (!s.issuedOn || !recipient) continue;
    const k = [digits(s.carrierCnpj), sender, recipient, s.issuedOn].join("|");
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const ctes of groups.values()) {
    if (ctes.length < 2) continue;
    const sorted = [...ctes].sort(byNumber);
    const freight = sorted.reduce(
      (t, r) => t + (r.freight.status === "informed" ? r.freight.value : 0),
      0,
    );
    const nfs = new Set(
      sorted.flatMap((r) => r.source!.invoiceKeys.map(digits).filter((k) => k.length === 44)),
    );
    const calc = ctx ? groupedFreight(sorted, ctx) : null;
    const value = !calc
      ? ""
      : calc.ok
        ? ` Frete agrupado pela tabela: ${brl(calc.grouped)}; desagrupado (cobrado): ${brl(calc.separate)}; diferença: ${calc.difference > 0 ? `${brl(calc.difference)} pagos a mais por não agrupar` : calc.difference < 0 ? `${brl(-calc.difference)} a menos que o agrupado` : "nenhuma"}.`
        : ` Frete agrupado não calculado: ${calc.reason}.`;
    const details = [
      `CT-es ${list(sorted.map((o) => o.number))}`,
      nfs.size ? `${nfs.size} NF-e${nfs.size === 1 ? "" : "s"}` : "",
      calc?.ok ? "" : `frete somado ${brl(freight)}`,
    ]
      .filter(Boolean)
      .join("; ");
    for (const r of sorted) {
      const related = sorted.filter((o) => o.key !== r.key).map((o) => o.number);
      add(r.key, {
        type: "grouping",
        text: `${sorted.length} CT-es no mesmo dia, do mesmo remetente para o mesmo destinatário (${details}): as notas poderiam ter ido num único CT-e.${value}`,
        related,
        ...(calc?.ok
          ? {
              grouped: {
                value: calc.grouped,
                separate: calc.separate,
                difference: calc.difference,
              },
            }
          : {}),
      });
    }
  }
  return out;
}

/** Acrescenta os achados entre CT-es aos registros (mantém os achados da tabela). */
export function withCrossFindings(records: CteRecord[], ctx?: AuditContext): CteRecord[] {
  const found = crossCteFindings(records, ctx);
  if (!found.size) return records;
  return records.map((r) => {
    const extra = found.get(r.key);
    if (!extra) return r;
    const own = (r.findings ?? []).filter((f) => f.type === "min_goods");
    return { ...r, findings: [...own, ...extra] };
  });
}
