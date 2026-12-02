import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import {
  deriveOccurrences,
  filterOccurrences,
  occurrenceId,
  occurrencesForDisplay,
  occurrencesToUpsert,
  type StoredOccurrence,
} from "./audit-occurrences";

const key = (n: number) => String(n).padStart(44, "3");
const cte = (n: number, over: Partial<CteRecord>): CteRecord => ({
  id: String(n),
  number: String(n),
  key: key(n),
  issuedAt: "20/11/2026",
  carrier: "TRANSCHERRER",
  branch: "ES",
  recipient: "",
  merchandise: { status: "missing" },
  weight: "",
  volumes: "",
  invoices: "",
  freight: { status: "informed", value: 80 },
  audited: { status: "informed", value: 68 },
  invoice: "",
  status: "Cobrado R$ 12,00 acima da tabela",
  components: [],
  auditOutcome: "acima",
  ...over,
});

describe("Ocorrências da Central de Alertas", () => {
  it("gera uma ocorrência por CT-e divergente ou pendente, com id estável", () => {
    const list = deriveOccurrences([
      cte(1, {}),
      cte(2, { auditOutcome: "conforme", status: "Conforme a tabela" }),
      cte(3, {
        auditOutcome: "pendente",
        status: "Sem tabela vigente",
        audited: { status: "pending" },
      }),
    ]);
    expect(list.map((o) => o.id)).toEqual([
      occurrenceId(key(1), "freight_difference"),
      occurrenceId(key(3), "audit_pending"),
    ]);
    expect(list[0]!.amount).toBe(12);
    expect(list[1]!.amount).toBeNull();
  });

  it("reprocessar não duplica nem regrava ocorrência sem mudança", () => {
    const derived = deriveOccurrences([cte(1, {})]);
    const stored: StoredOccurrence[] = derived.map((d) => ({ ...d, status: "PENDENTE" }));
    expect(occurrencesToUpsert([...derived, ...derived], [])).toHaveLength(1);
    expect(occurrencesToUpsert(derived, stored)).toEqual([]);
  });

  it("nova auditoria não volta uma ocorrência resolvida para pendente", () => {
    const [first] = deriveOccurrences([cte(1, {})]);
    const stored: StoredOccurrence[] = [{ ...first!, status: "RESOLVIDO" }];
    const changed = deriveOccurrences([
      cte(1, {
        freight: { status: "informed", value: 90 },
        status: "Cobrado R$ 22,00 acima da tabela",
      }),
    ]);
    const rows = occurrencesToUpsert(changed, stored);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "RESOLVIDO", amount: 22 });
  });

  it("resolvidas ficam ocultas por padrão e aparecem com o filtro", () => {
    const [a, b] = deriveOccurrences([cte(1, {}), cte(2, {})]);
    const list: StoredOccurrence[] = [
      { ...a!, status: "RESOLVIDO" },
      { ...b!, status: "EM ANÁLISE" },
    ];
    expect(filterOccurrences(list, {}).map((o) => o.status)).toEqual(["EM ANÁLISE"]);
    expect(filterOccurrences(list, { status: "all" })).toHaveLength(2);
    expect(filterOccurrences(list, { status: "RESOLVIDO" })).toHaveLength(1);
  });
  it("a tela mostra o status gravado, os alertas novos como pendentes e mantém os antigos", () => {
    const [a, b] = deriveOccurrences([cte(1, {}), cte(2, {})]);
    const gone: StoredOccurrence = {
      ...a!,
      id: occurrenceId(key(9), "freight_difference"),
      cte_key: key(9),
      status: "EM ANÁLISE",
    };
    const list = occurrencesForDisplay([a!, b!], [{ ...a!, status: "RESOLVIDO" }, gone]);
    expect(list.find((o) => o.id === a!.id)?.status).toBe("RESOLVIDO");
    expect(list.find((o) => o.id === b!.id)?.status).toBe("PENDENTE");
    expect(list.find((o) => o.id === gone.id)?.status).toBe("EM ANÁLISE");
    expect(list).toHaveLength(3);
    // Resolvida some da lista padrão (em aberto).
    expect(filterOccurrences(list, {}).map((o) => o.id)).not.toContain(a!.id);
  });
});
