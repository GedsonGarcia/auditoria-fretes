import { createContext, useContext, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  readAuditData,
  saveAuditRecord,
  importInvoices,
  saveSquare,
  updateSquare,
  deleteVersion,
  deleteInvoice,
  deleteSquare,
} from "@/lib/audit.functions";
import { parseInvoiceSheet, type SheetInvoice } from "@/lib/invoice-sheet";
import type { InvoiceImportResult } from "@/lib/invoice-import";
import { CTE_IMPORT_BATCH, importCtes, listCtesByKeys } from "@/lib/cte-source.functions";
import type { FolderInvoice, KnownCte } from "@/lib/invoice-folder";
import { readSpreadsheetRows } from "@/lib/xlsx";
import {
  mutationSchema,
  squareImportSchema,
  squareUpdateSchema,
  squareDeleteSchema,
  versionDeleteSchema,
  invoiceDeleteSchema,
  errorMessage,
} from "@/lib/audit-schemas";
import { useAuditSession } from "./AuditSession";

export type FolderImportResult = {
  newCtes: number;
  imported: string[];
  failed: { number: string; error: string }[];
};
type Data = Awaited<ReturnType<typeof readAuditData>>;
const empty: Data = {
  roles: [],
  carriers: [],
  branches: [],
  squares: [],
  versions: [],
  invoices: [],
  items: [],
  access: [],
  localities: [],
};
const DataContext = createContext<{
  data: Data;
  canWrite: boolean;
  admin: boolean;
  loading: boolean;
  /** Quando os cadastros foram lidos do banco (ms); 0 antes da primeira carga. */
  updatedAt: number;
  error: string;
  save: (value: unknown) => Promise<void>;
  /** Grava a praça e devolve o id dela. */
  saveSquare: (value: unknown) => Promise<string>;
  updateSquare: (value: unknown) => Promise<void>;
  deleteSquare: (id: string) => Promise<void>;
  deleteVersion: (id: string) => Promise<void>;
  /** Exclui uma fatura lançada errada (com os itens), para importá-la de novo. */
  deleteInvoice: (id: string) => Promise<void>;
  importFile: (file: File) => Promise<InvoiceImportResult>;
  /** Importa uma fatura digitada: transportadora, número e os números dos CT-es. */
  importInvoice: (invoice: SheetInvoice, source: string) => Promise<InvoiceImportResult>;
  /** CT-es que já estão no portal, pelas chaves de acesso. */
  findCtes: (keys: string[]) => Promise<KnownCte[]>;
  /** Importa as faturas prontas de uma pasta: os CT-es que faltam e depois cada fatura. */
  importFolder: (
    invoices: FolderInvoice[],
    onProgress: (text: string) => void,
  ) => Promise<FolderImportResult>;
} | null>(null);
export function AuditDataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuditSession();
  const client = useQueryClient();
  const read = useServerFn(readAuditData);
  const saveFn = useServerFn(saveAuditRecord);
  const importFn = useServerFn(importInvoices);
  const importCtesFn = useServerFn(importCtes);
  const findCtesFn = useServerFn(listCtesByKeys);
  const squareFn = useServerFn(saveSquare);
  const updateSquareFn = useServerFn(updateSquare);
  const deleteSquareFn = useServerFn(deleteSquare);
  const deleteVersionFn = useServerFn(deleteVersion);
  const deleteInvoiceFn = useServerFn(deleteInvoice);
  const query = useQuery({
    queryKey: ["audit-data", user?.id],
    queryFn: () => read(),
    enabled: Boolean(user),
    retry: false,
    // Cadastros mudam pelo próprio portal (cada gravação já relê os dados). Não relê tudo a
    // cada volta para a aba do navegador: era uma das causas da lentidão.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const data = user ? (query.data ?? empty) : empty;
  const admin = data.roles.includes("admin");
  return (
    <DataContext.Provider
      value={{
        data,
        canWrite: admin || data.roles.includes("transportes"),
        admin,
        loading: query.isLoading && Boolean(user),
        updatedAt: query.dataUpdatedAt,
        error: query.error ? errorMessage(query.error) : "",
        save: async (value) => {
          const checked = mutationSchema.parse(value);
          await saveFn({ data: checked });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
        },
        saveSquare: async (value) => {
          const checked = squareImportSchema.parse(value);
          const saved = await squareFn({ data: checked });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
          return String(saved.id);
        },
        updateSquare: async (value) => {
          await updateSquareFn({ data: squareUpdateSchema.parse(value) });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
        },
        deleteSquare: async (id) => {
          await deleteSquareFn({ data: squareDeleteSchema.parse({ id }) });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
        },
        deleteVersion: async (id) => {
          await deleteVersionFn({ data: versionDeleteSchema.parse({ id }) });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
        },
        deleteInvoice: async (id) => {
          await deleteInvoiceFn({ data: invoiceDeleteSchema.parse({ id }) });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
        },
        importFile: async (file) => {
          if (file.size > 5_000_000) throw new Error("O arquivo excede o limite de 5 MB.");
          const invoices = parseInvoiceSheet(await readSpreadsheetRows(file));
          const result = await importFn({ data: { file_name: file.name, invoices } });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
          return result;
        },
        importInvoice: async (invoice, source) => {
          const result = await importFn({ data: { file_name: source, invoices: [invoice] } });
          await client.invalidateQueries({ queryKey: ["audit-data"] });
          return result;
        },
        findCtes: async (keys) => {
          const records = await findCtesFn({ data: { keys } });
          return records.map((c) => ({
            key: c.key,
            amount: c.freight.status === "informed" ? c.freight.value : null,
            parties: [c.source?.payerCnpj, c.source?.senderCnpj, c.source?.recipientCnpj].map((p) =>
              (p ?? "").replace(/\D/g, ""),
            ),
          }));
        },
        importFolder: async (invoices, onProgress) => {
          const ctes = [
            ...new Map(invoices.flatMap((i) => i.newCtes).map((c) => [c.access_key, c])).values(),
          ];
          const result: FolderImportResult = { newCtes: 0, imported: [], failed: [] };
          try {
            for (let i = 0; i < ctes.length; i += CTE_IMPORT_BATCH) {
              onProgress(`Importando ${ctes.length.toLocaleString("pt-BR")} CT-e(s)…`);
              const r = await importCtesFn({ data: { ctes: ctes.slice(i, i + CTE_IMPORT_BATCH) } });
              result.newCtes += r.inserted;
            }
            // Uma fatura por vez: um erro numa delas não impede as outras.
            for (const [index, invoice] of invoices.entries()) {
              onProgress(`Importando fatura ${index + 1} de ${invoices.length}…`);
              try {
                await importFn({
                  data: {
                    file_name: `Pasta: fatura ${invoice.number}`,
                    invoices: [
                      {
                        cnpj: invoice.carrierCnpj,
                        number: invoice.number,
                        issued_on: null,
                        due_on: invoice.dueOn,
                        declared_total: invoice.total,
                        ctes: invoice.keys,
                      },
                    ],
                  },
                });
                result.imported.push(invoice.number);
              } catch (error) {
                result.failed.push({ number: invoice.number, error: errorMessage(error) });
              }
            }
          } finally {
            await Promise.all(
              ["audit-data", "cte-list", "invoice-ctes"].map((key) =>
                client.invalidateQueries({ queryKey: [key] }),
              ),
            );
          }
          return result;
        },
      }}
    >
      {children}
    </DataContext.Provider>
  );
}
export function useAuditData() {
  const value = useContext(DataContext);
  if (!value) throw new Error("Dados da auditoria indisponíveis.");
  return value;
}
