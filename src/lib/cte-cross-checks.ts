import type { CteFinding, CteRecord } from "@/components/audit/cte-detail-data";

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

/** Devolve os achados entre CT-es, por chave do CT-e. */
export function crossCteFindings(records: CteRecord[]): Map<string, CteFinding[]> {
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
    for (const r of sorted) {
      const related = sorted.filter((o) => o.key !== r.key).map((o) => o.number);
      add(r.key, {
        type: "grouping",
        text: `${sorted.length} CT-es no mesmo dia, do mesmo remetente para o mesmo destinatário (CT-es ${list(sorted.map((o) => o.number))}; ${nfs.size ? `${nfs.size} NF-e${nfs.size === 1 ? "" : "s"}; ` : ""}frete somado ${brl(freight)}): as notas poderiam ter ido num único CT-e.`,
        related,
      });
    }
  }
  return out;
}

/** Acrescenta os achados entre CT-es aos registros (mantém os achados da tabela). */
export function withCrossFindings(records: CteRecord[]): CteRecord[] {
  const found = crossCteFindings(records);
  if (!found.size) return records;
  return records.map((r) => {
    const extra = found.get(r.key);
    if (!extra) return r;
    const own = (r.findings ?? []).filter((f) => f.type === "min_goods");
    return { ...r, findings: [...own, ...extra] };
  });
}
