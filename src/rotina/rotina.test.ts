import { File as NodeFile } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { mapImportedCte, type ImportedCteRow } from "@/lib/cte-imported";
import { parseCteXml } from "@/lib/cte-xml";
import { deriveOccurrences, occurrencesForDisplay } from "@/lib/audit-occurrences";
import { assertReadOnly, databricksQuery, type StatementBody } from "./databricks";
import { changedPickups, DISCOVER_SQL, fetchPickups, rowWithPickups } from "./embarques";
import { importXmls, updatePickups } from "./etapas";
import { NodeDomParser } from "./xml-parser";

const nf = (n: number) => String(n).padStart(44, "0");
const cteKey = "35261211222333000181570010000012341000012345";
const xml = `<?xml version="1.0"?><cteProc xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte Id="CTe${cteKey}"><ide><mod>57</mod><nCT>1234</nCT><dhEmi>2026-12-10T10:00:00-03:00</dhEmi><toma3><toma>0</toma></toma3></ide><emit><CNPJ>11222333000181</CNPJ><xNome>T &amp; T</xNome></emit><rem><CNPJ>07523452000105</CNPJ></rem><dest><CNPJ>99888777000166</CNPJ></dest><vPrest><vTPrest>10.50</vTPrest><vRec>10.50</vRec></vPrest><infCTeNorm><infDoc><infNFe><chave>${nf(1)}</chave></infNFe></infDoc></infCTeNorm></infCte></CTe><protCTe><infProt><chCTe>${cteKey}</chCTe><cStat>100</cStat></infProt></protCTe></cteProc>`;

describe("leitura dos XMLs fora do navegador", () => {
  it("dá o mesmo resultado do navegador e recusa XML quebrado", () => {
    const browser = parseCteXml(xml);
    expect(browser.ok).toBe(true);
    vi.stubGlobal("DOMParser", NodeDomParser);
    try {
      expect(parseCteXml(xml)).toEqual(browser);
      expect(parseCteXml("<cteProc><a></cteProc>").ok).toBe(false);
      expect(parseCteXml("")).toEqual({ ok: false, error: "arquivo não é um XML válido" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("consulta ao Databricks", () => {
  it("só aceita leitura", () => {
    expect(assertReadOnly("-- nota\nSELECT 'drop; table' AS x;")).toBe("SELECT 'drop; table' AS x");
    expect(() => assertReadOnly(DISCOVER_SQL)).not.toThrow();
    for (const bad of [
      "DELETE FROM t",
      "WITH a AS (SELECT 1) INSERT INTO t SELECT * FROM a",
      "SELECT 1; DROP TABLE t",
    ])
      expect(() => assertReadOnly(bad)).toThrow();
  });

  const body = (total: number, rows: string[][]): StatementBody => ({
    status: { state: "SUCCEEDED" },
    manifest: { schema: { columns: [{ name: "a" }] }, total_row_count: total },
    result: { data_array: rows },
  });

  it("espera a consulta terminar e recusa resposta incompleta", async () => {
    const api = vi
      .fn()
      .mockResolvedValueOnce({ statement_id: "s1", status: { state: "RUNNING" } })
      .mockResolvedValueOnce(body(1, [["x"]]));
    expect(await databricksQuery(api, "w", { pollMs: 0 })("SELECT 1", {})).toEqual([{ a: "x" }]);
    expect(api.mock.calls[1]).toEqual(["get", "/api/2.0/sql/statements/s1"]);
    const short = vi.fn().mockResolvedValue(body(2, [["x"]]));
    await expect(databricksQuery(short, "w")("SELECT 1", {})).rejects.toThrow("incompleta");
  });
});

describe("datas de embarque", () => {
  const sql = "SELECT chave_nfe, data_embarque FROM t WHERE array_contains(split(:chaves, ','), c)";

  it("fica com a primeira data e recusa data com hora", async () => {
    const rows = [
      { chave_nfe: nf(1), data_embarque: "2026-12-02" },
      { chave_nfe: nf(1), data_embarque: "2026-12-01" },
      { chave_nfe: nf(9), data_embarque: "2026-12-01" },
      { chave_nfe: nf(2), data_embarque: null },
    ];
    const dates = await fetchPickups(async () => rows, sql, [nf(1), nf(2)]);
    expect([...dates]).toEqual([[nf(1), "2026-12-01"]]);
    const timed = [{ chave_nfe: nf(1), data_embarque: "2026-12-02T01:00:00Z" }];
    await expect(fetchPickups(async () => timed, sql, [nf(1)])).rejects.toThrow("só a data");
    await expect(fetchPickups(async () => [], "SELECT 1", [nf(1)])).rejects.toThrow(":chaves");
  });

  it("aponta só o que mudou e preserva CEP, ICMS e datas anteriores", () => {
    const icms = { rate: 12, dest_cep: "29000000", nf_embarques: { [nf(1)]: "2026-12-01" } };
    const row = { access_key: cteKey, invoice_keys: [nf(1), nf(2)], icms };
    expect(changedPickups([row], new Map([[nf(1), "2026-12-01"]])).size).toBe(0);
    const changed = changedPickups([row], new Map([[nf(2), "2026-12-03"]])).get(cteKey)!;
    const next = rowWithPickups(row, changed);
    expect(next.icms).toEqual({
      rate: 12,
      dest_cep: "29000000",
      nf_embarques: { [nf(1)]: "2026-12-01", [nf(2)]: "2026-12-03" },
    });
    const record = mapImportedCte({
      ...next,
      number: "1",
      issued_at: "2026-12-10T12:00:00Z",
    } as unknown as ImportedCteRow);
    expect(record.source?.pickupDates).toEqual(next.icms!["nf_embarques"]);
  });
});

/** Portal de teste: devolve as linhas dadas em qualquer consulta e registra as gravações. */
function fakePortal(rows: Record<string, unknown>[]) {
  const sent: Record<string, unknown>[][] = [];
  const query = {
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
  } as Record<string, unknown>;
  for (const m of ["select", "in", "gte", "order", "range"]) query[m] = () => query;
  const portal = {
    from: () => query,
    rpc: async (_: string, a: { payload: { ctes: Record<string, unknown>[] } }) => {
      sent.push(a.payload.ctes);
      return { data: { inserted: 0, updated: a.payload.ctes.length }, error: null };
    },
  } as unknown as SupabaseClient<Database>;
  return { portal, sent };
}

describe("etapas", () => {
  const quiet = { simulate: false, log: () => {} };
  const file = () => new NodeFile([xml], "a.xml") as unknown as File;

  it("envia só o CT-e que o portal não tem, e nada na simulação", async () => {
    const known = fakePortal([{ access_key: cteKey, total_freight: 1 }]);
    await importXmls(known.portal, [file()], quiet);
    expect(known.sent).toHaveLength(0);
    const empty = fakePortal([]);
    await importXmls(empty.portal, [file()], { ...quiet, simulate: true });
    expect(empty.sent).toHaveLength(0);
    await importXmls(empty.portal, [file()], quiet);
    expect(empty.sent[0]?.[0]).toMatchObject({ access_key: cteKey, invoice_keys: [nf(1)] });
  });

  it("regrava só o CT-e com data nova; sem nenhuma resposta, não altera nada", async () => {
    const row = { access_key: cteKey, invoice_keys: [nf(1)], icms: null, number: "1234" };
    const { portal, sent } = fakePortal([row]);
    const sql = "SELECT :chaves";
    await expect(updatePickups(portal, async () => [], sql, "x", quiet)).rejects.toThrow(
      "Nada foi alterado",
    );
    expect(sent).toHaveLength(0);
    const answer = async () => [{ chave_nfe: nf(1), data_embarque: "2026-12-09" }];
    await updatePickups(portal, answer, sql, "x", quiet);
    expect(sent[0]?.[0]).toMatchObject({
      number: "1234",
      icms: { nf_embarques: { [nf(1)]: "2026-12-09" } },
    });
  });
});

describe("Central de Alertas", () => {
  it("tira da lista o agrupamento em aberto quando a coleta foi em dias diferentes", () => {
    const base = {
      id: `${cteKey}:grouping`,
      cte_key: cteKey,
      cte_number: "1234",
      type: "grouping" as const,
      carrier: "",
      branch: "",
      issued_on: null,
      description: "",
      amount: null,
    };
    const open = { ...base, status: "PENDENTE" as const };
    expect(occurrencesForDisplay(deriveOccurrences([]), [open])).toHaveLength(1);
    expect(occurrencesForDisplay([], [open], new Set([cteKey]))).toHaveLength(0);
    const solved = { ...base, status: "RESOLVIDO" as const };
    expect(occurrencesForDisplay([], [solved], new Set([cteKey]))).toHaveLength(1);
  });
});
