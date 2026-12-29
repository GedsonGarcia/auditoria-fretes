import { createElement, Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { withCrossFindings } from "@/lib/cte-cross-checks";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  Download,
  Plus,
  Upload,
  LayoutDashboard,
  Files,
  FileCheck,
  TableProperties,
  Flag,
  X,
  Settings,
  Search,
  Pencil,
  TriangleAlert,
  Wallet,
  Link2,
  FileX,
  FileText,
  BarChart3,
  Lightbulb,
  History,
  Truck,
  MapPin,
  PiggyBank,
  Scale,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { AuditSettings } from "./AuditSettings";
import { CteDetails, CteRows } from "./CteDetails";
import { CteImportButton } from "./CteImportButton";
import { DualScroll } from "./DualScroll";
import { Overview } from "./Overview";
import { InvoiceImport } from "./InvoiceImport";
import { DashRail, DashTopo, useMenuCollapsed } from "./DashShell";
import { TacCommercialCard } from "./TacCommercialCard";
import { TableImport, type ImportPlan } from "./TableImport";
import { RegionBar } from "./RegionBar";
import {
  bandsToRecord,
  commercialToRecord,
  regionsFromVersion,
  regionsToRecord,
  slotKey,
  tableStatus,
  hasProvidedValues,
} from "@/lib/table-regions";
import type { CteRecord } from "./cte-detail-data";
import { getCteSearchState, sameCteFilters, useCteList, useCteSearchState, type InvoiceKeyIndex } from "./useCteList";
import { carrierFilterCnpj, carrierFilterKey, carrierFilterOptions } from "@/lib/cte-carrier-filter";
import type { CteSearchRequest } from "@/lib/cte-list-schema";
import type { InvoiceImportResult } from "@/lib/invoice-import";
import { auditInvoice } from "@/lib/invoice-audit";
import { useInvoiceCteAudit } from "./useInvoiceAudit";
import { useCteAdjustments } from "./useCteAdjustments";
import { useCteCorrections } from "./useCteCorrections";
import { usePpvRules } from "./usePpvRules";
import { invoiceItemsPpv, matchesPpvFilter } from "@/lib/ppv";
import {
  INVOICE_CTE_FILTERS,
  InvoiceCteCount,
  InvoiceCtesDialog,
  InvoiceImportSummary,
  InvoiceSituation,
  InvoicePpvCell,
  AuditedValue,
  DivergentValue,
  matchesInvoiceCteFilter,
} from "./InvoiceCtes";
import { linkInvoices } from "@/lib/cte-mapping";
import { auditCte } from "@/lib/cte-audit";
import layout from "./approved-layout.json";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";
import { UserMenu } from "./AuditGate";
import { SquareEditor } from "./SquareEditor";
import { FeeListsEditor } from "./FeeListsEditor";
import { SaveAsNewTableDialog, type SaveAsNewChoice } from "./SaveAsNewTableDialog";
import { leadTimesFromConfig, leadTimesToRows, validateLeadTimes } from "@/lib/lead-times";
import { AlertCenter } from "./AlertCenter";
import { BidWorkspace } from "./BidWorkspace";
import { SavingWorkspace } from "./SavingWorkspace";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { Help, HelpTooltipHost } from "./Help";
import { helpFor } from "@/lib/field-help";
import {
  feeListsFromConfig,
  tdaToRows,
  tdeToRows,
  trtToRows,
  validateTda,
  validateTde,
  validateTrt,
  type TdaRow,
  type TdeRow,
} from "@/lib/fee-lists";
import { CalcRulesEditor } from "./CalcRulesEditor";
import {
  COMMERCIAL_FIELDS,
  DEFAULT_CONFIG,
  DEFAULT_RULES,
  fieldUnit,
  TAC_FIXED_FIELD,
  TAC_PERCENT_FIELD,
  ruleFormulaError,
  ruleToRecord,
  type CommercialValues,
  type FeeRule,
  type FreightConfig,
} from "@/lib/freight-rules";
import {
  carrierMatches,
  currentVersions,
  nextFocusable,
  carrierSquareRename,
  planSquareCopy,
  versionChain,
  versionNumber,
  versionToForm,
} from "@/lib/table-versions";
import { GENERAL_LOCALITY } from "@/lib/square-localities";
import { errorMessage } from "@/lib/audit-schemas";
import { parseInvoiceSheet } from "@/lib/invoice-sheet";
import { buildXlsx, readSpreadsheetRows } from "@/lib/xlsx";

type ThemeMode = "system" | "light" | "dark";
function textOf(node: LayoutNode): string {
  return typeof node === "string" ? node : node.children.map(textOf).join(" ");
}
/** Texto próprio do nó (sem o dos filhos, ex.: um <label> sem as opções do <select> dentro). */
function ownText(node: LayoutNode): string {
  return typeof node === "string"
    ? node
    : node.children.filter((c): c is string => typeof c === "string").join(" ");
}
/** Escopo de ajuda de cada nó do layout: a tela ou a janela em que ele está. */
const HELP_SCOPE = new WeakMap<object, string>();
const SCOPE_OF: Record<string, string> = {
  "view-overview": "overview",
  "view-upload": "upload",
  "view-invoices": "invoices",
  "view-invoice-detail": "invoices",
  "view-ctes": "ctes",
  "view-tables": "tables",
  "view-alerts": "alerts",
  "modal-rule": "rule",
  "modal-carrier": "carrier",
};
(function mark(node: LayoutNode, scope: string) {
  if (typeof node === "string") return;
  const next = SCOPE_OF[String(node.attrs["id"] ?? "")] ?? scope;
  HELP_SCOPE.set(node, next);
  for (const child of node.children) mark(child, next);
})(layout as LayoutNode, "");
/** Ícone de ajuda do rótulo, coluna ou título, quando há texto para ele. */
function helpOf(node: LayoutNode) {
  if (typeof node === "string") return null;
  const text = helpFor(ownText(node), HELP_SCOPE.get(node));
  return text ? <Help text={text} /> : null;
}
function findClass(node: LayoutNode, name: string): LayoutNode | undefined {
  if (typeof node === "string") return undefined;
  const classes = String(node.attrs["class"] || "").split(" ");
  if (classes.includes(name)) return node;
  for (const child of node.children) {
    const found = findClass(child, name);
    if (found) return found;
  }
  return undefined;
}
function hasId(node: LayoutNode, id: string): boolean {
  if (typeof node === "string") return false;
  return node.attrs["id"] === id || node.children.some((c) => hasId(c, id));
}
function kpiIcon(label: string): LucideIcon {
  const t = label.toLowerCase();
  if (t.includes("alerta") || t.includes("diverg")) return TriangleAlert;
  if (t.includes("valor")) return Wallet;
  if (t.includes("sem fatura")) return FileX;
  if (t.includes("associad") || t.includes("conciliad") || t.includes("com fatura")) return Link2;
  if (t.includes("fatura")) return Files;
  return FileText;
}
function panelIcon(title: string): { Icon: LucideIcon; tone: "" | "red" | "green" } {
  const t = title.toLowerCase();
  if (t.includes("volume")) return { Icon: BarChart3, tone: "" };
  if (t.includes("alerta") || t.includes("ocorrência")) return { Icon: TriangleAlert, tone: "red" };
  if (t.includes("insight")) return { Icon: Lightbulb, tone: "green" };
  if (t.includes("resumo")) return { Icon: Scale, tone: "green" };
  if (t.includes("histórico")) return { Icon: History, tone: "" };
  if (t.includes("arquivo")) return { Icon: Upload, tone: "" };
  if (t.includes("transportadora")) return { Icon: Truck, tone: "" };
  if (t.includes("praça")) return { Icon: MapPin, tone: "" };
  if (t.includes("tabela") || t.includes("condiç") || t.includes("leiaute"))
    return { Icon: TableProperties, tone: "" };
  if (t.includes("ct-e")) return { Icon: FileCheck, tone: "" };
  if (t.includes("fatura")) return { Icon: Files, tone: "" };
  return { Icon: FileText, tone: "" };
}
type LayoutNode =
  | string
  | { tag: string; attrs: Record<string, string | number | boolean>; children: LayoutNode[] };
export type AuditView =
  "overview" | "upload" | "invoices" | "ctes" | "tables" | "bid" | "saving" | "alerts" | "settings";
const destinations = {
  overview: "/",
  upload: "/importar-faturas",
  invoices: "/auditoria-faturas",
  ctes: "/auditoria-ctes",
  tables: "/tabelas-frete",
  bid: "/bid",
  saving: "/saving",
  alerts: "/central-alertas",
  settings: "/configuracoes",
} as const;
const names = {
  overview: "Visão Geral",
  upload: "Importar Faturas",
  invoices: "Auditoria de Faturas",
  ctes: "Auditoria de CT-es",
  tables: "Tabelas de Frete",
  bid: "BID de Frete",
  saving: "Saving de Frete",
  alerts: "Central de Alertas",
  settings: "Configurações",
};
const icons = {
  overview: LayoutDashboard,
  upload: Upload,
  invoices: Files,
  ctes: FileCheck,
  tables: TableProperties,
  bid: Scale,
  saving: PiggyBank,
  alerts: Flag,
  settings: Settings,
};
const commercial = COMMERCIAL_FIELDS;
// Componentes comerciais agrupados na tela (a ordem e os nomes gravados não mudam).
const GROUPED: Record<string, string[]> = {
  "Frete base": ["FRETE VALOR (% SOBRE $ NF)", "FRETE PESO (GATILHO)", "FRETE MÍNIMO", "FATOR DE CUBAGEM", "DESPACHO (OU COLETA)", "PEDÁGIO"],
  "Seguro e risco": ["GRIS (% SOBRE $ NF)", "GRIS MÍNIMO", "AD VALOREM (% SOBRE $ NF)", "ADV MÍNIMO"],
  "Taxas fixas": ["SEC/CAT", "TAS", "TRF (%)", "TRF (R$)"],
  "Taxas condicionais (TDE, TDA, TRT, EMEX)": ["TDE", "TDE (%)", "TDE MÍNIMO", "TDA", "TDA (%)", "TDA MÍNIMO", "TRT", "TRT MÍNIMO", "EMEX (R$/100KG)", "EMEX (%)", "EMEX MÍNIMO"],
  "Adicional de frete": [TAC_PERCENT_FIELD],
};
const placed = new Set(Object.values(GROUPED).flat());
const COMMERCIAL_GROUPS = [
  ...Object.entries(GROUPED).map(([title, fields]) => ({ title, fields: fields.filter((f) => commercial.includes(f)) })),
  { title: "Outras", fields: commercial.filter((f) => !placed.has(f) && f !== TAC_FIXED_FIELD) },
].filter((g) => g.fields.length);
/** Sufixo curto da unidade, mostrado dentro do campo. */
function unitSuffix(name: string) {
  const unit = fieldUnit(name);
  if (unit.startsWith("kg por m³")) return "kg/m³";
  if (unit.startsWith("R$/kg")) return "R$/kg";
  if (unit.includes("100 kg")) return "R$/100kg";
  if (unit.startsWith("%")) return "%";
  return "R$";
}
const TEMPLATE_HEADERS = ["CNPJ da transportadora", "Número da fatura", "Número do CT-e"];
function downloadTemplate() {
  const bytes = buildXlsx("Fatura", [TEMPLATE_HEADERS], [26, 20, 20]);
  const url = URL.createObjectURL(
    new Blob([bytes.slice().buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "modelo_fatura_ancora.xlsx";
  a.click();
  URL.revokeObjectURL(url);
}
/** Resumo da planilha escolhida (lida no navegador antes de enviar). */
async function previewInvoiceFile(file: File) {
  try {
    const invoices = parseInvoiceSheet(await readSpreadsheetRows(file));
    const ctes = invoices.reduce((n, i) => n + i.ctes.length, 0);
    return {
      ok: true,
      text: `${invoices.length} fatura(s) com ${ctes} CT-e(s): ${invoices
        .slice(0, 5)
        .map((i) => `${i.number} (${i.ctes.length})`)
        .join(", ")}${invoices.length > 5 ? "…" : ""}. Clique em Importar faturas para buscar os CT-es.`,
    };
  } catch (error) {
    return { ok: false, text: errorMessage(error) };
  }
}
function Options({ values }: { values: string[] }) {
  return (
    <>
      {values.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </>
  );
}
const dateBrIso = (value: string) => value.split("-").reverse().join("/");
export function ApprovedAudit({ view, ctes = [] }: { view: AuditView; ctes?: CteRecord[] }) {
  const { data, canWrite, save, saveSquare, importFile, error, loading, deleteVersion, deleteInvoice, updatedAt } = useAuditData();
  const [saveAsNew, setSaveAsNew] = useState<{ from: string; to: string; squaresToCopy: number; resolve: (choice: SaveAsNewChoice) => void } | null>(null);
  const askSaveAsNew = (from: string, to: string, squaresToCopy: number) =>
    new Promise<SaveAsNewChoice>((resolve) => setSaveAsNew({ from, to, squaresToCopy, resolve }));
  const [historyNotice, setHistoryNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [deletingVersion, setDeletingVersion] = useState<string | null>(null);
  const [deletingInvoice, setDeletingInvoice] = useState<string | null>(null);
  // Fatura lançada errada: exclui com os itens para importar de novo (os CT-es importados ficam).
  const removeInvoice = async (v: { id: string; number: string }, carrier: string, ctes: number) => {
    if (
      !window.confirm(
        `Excluir a fatura ${v.number}${carrier ? ` de ${carrier}` : ""} (${ctes} CT-e${ctes === 1 ? "" : "s"})?\n\nA fatura e a lista de CT-es dela saem do portal. Os CT-es importados (XML) e os ajustes continuam. Depois, importe a fatura corrigida.\n\nEsta ação não pode ser desfeita.`,
      )
    )
      return;
    setDeletingInvoice(v.id);
    try {
      await deleteInvoice(v.id);
      window.alert(`Fatura ${v.number} excluída. Agora importe a fatura corrigida.`);
    } catch (err) {
      window.alert(errorMessage(err));
    } finally {
      setDeletingInvoice(null);
    }
  };
  const removeVersion = async (v: { id: string; valid_from: string; valid_until: string | null }, label: string) => {
    if (!window.confirm(`Excluir a ${label} da tabela (vigência ${dateBr(v.valid_from)} a ${v.valid_until ? dateBr(v.valid_until) : "sem término"})? Esta ação não pode ser desfeita.`)) return;
    setDeletingVersion(v.id);
    try {
      await deleteVersion(v.id);
      setHistoryNotice({ tone: "ok", text: `${label} excluída. As demais versões foram renumeradas.` });
    } catch (err) {
      setHistoryNotice({ tone: "error", text: errorMessage(err) });
    } finally {
      setDeletingVersion(null);
    }
  };
  const { user } = useAuditSession();
  const [busy, setBusy] = useState(false);
  const [invoiceFilter, setInvoiceFilter] = useState("");
  // Filtros da relação de CT-es (cte-*) continuam ao trocar de aba: começam do estado salvo.
  const [filters, setFilters] = useState<Record<string, string>>(() => ({
    ...getCteSearchState().filters,
  }));
  const [selectedCte, setSelectedCte] = useState<CteRecord | null>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [tab, setTab] = useState("commercial");
  // Campos obrigatórios do formulário de tabela (lidos do DOM, que é não controlado), para o
  // status de cada guia na navegação lateral.
  const [ruleRequired, setRuleRequired] = useState({ carrier: false, branch: false, start: false });
  const readRuleRequired = () => {
    const value = (fieldId: string) => {
      const el = document.getElementById(fieldId);
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.value.trim() : "";
    };
    const next = {
      carrier: Boolean(value("rule-carrier")),
      branch: Boolean(value("rule-branch")),
      start: Boolean(value("rule-start")),
    };
    setRuleRequired((old) =>
      old.carrier === next.carrier && old.branch === next.branch && old.start === next.start
        ? old
        : next,
    );
  };
  useEffect(() => {
    const onField = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && ["rule-carrier", "rule-branch", "rule-start"].includes(target.id))
        readRuleRequired();
    };
    document.addEventListener("input", onField, true);
    document.addEventListener("change", onField, true);
    return () => {
      document.removeEventListener("input", onField, true);
      document.removeEventListener("change", onField, true);
    };
  }, []);
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<{ ok: boolean; text: string } | null>(null);
  const [importResult, setImportResult] = useState<InvoiceImportResult | null>(null);
  const [openInvoiceId, setOpenInvoiceId] = useState<string | null>(null);
  const [commercialValues, setCommercialValues] = useState<CommercialValues>({});
  // Regiões da tabela: a aba ativa fica em commercialValues/bands; as demais, em regionSlots
  // ("" = valores padrão, fora das regiões).
  type RegionSlot = { values: CommercialValues; bands: { weight: string; value: string }[] };
  const [regionSlots, setRegionSlots] = useState<Record<string, RegionSlot>>({});
  const [regionOrder, setRegionOrder] = useState<string[]>([]);
  const [activeRegion, setActiveRegion] = useState("");
  // Valores salvos de cada aba (botão "Salvar valores da praça"); "" = Padrão.
  const [savedSlots, setSavedSlots] = useState<Record<string, string>>({});
  /** Valores preenchidos pela importação ("praça|campo"), para marcar "Importado" no formulário. */
  const [importedMarks, setImportedMarks] = useState<Record<string, { value: string; source: string; note?: string }>>({});
  const [rules, setRules] = useState<FeeRule[]>(() => DEFAULT_RULES.map((r) => ({ ...r })));
  const [freightConfig, setFreightConfig] = useState<FreightConfig>(DEFAULT_CONFIG);
  const [tableSearch, setTableSearch] = useState("");
  const [editingVersion, setEditingVersion] = useState<string | null>(null);
  // Guias 5, 6 e 7: listas específicas de TDA, TDE e TRT da versão (configuration.tda_list / tde_list / trt_list).
  const [tdaRows, setTdaRows] = useState<TdaRow[]>([]);
  const [trtRows, setTrtRows] = useState<TdaRow[]>([]);
  const [tdeRows, setTdeRows] = useState<TdeRow[]>([]);
  // Guia 8: prazos de entrega (configuration.prazo_list), para o BID e a troca de transportadora.
  const [prazoRows, setPrazoRows] = useState<TdaRow[]>([]);
  const [cteSearchState, updateCteSearch] = useCteSearchState();
  const [filterReset, setFilterReset] = useState(0);
  const [tableBranch, setTableBranch] = useState("");
  const [tableSituation, setTableSituation] = useState<"" | "green" | "gray" | "amber" | "red">("");
  const ctePeriod = cteSearchState.draft;
  const cteSearch = cteSearchState.draft.search;
  const setCtePeriod = (change: (old: { from: string; to: string }) => { from: string; to: string }) =>
    updateCteSearch((old) => ({ ...old, draft: { ...old.draft, ...change(old.draft) } }));
  const setCteSearch = (search: string) =>
    updateCteSearch((old) => ({ ...old, draft: { ...old.draft, search } }));
  useEffect(() => {
    const cteFilters = Object.fromEntries(Object.entries(filters).filter(([k]) => k.startsWith("cte-")));
    if (JSON.stringify(cteFilters) !== JSON.stringify(getCteSearchState().filters))
      updateCteSearch((old) => ({ ...old, filters: cteFilters }));
  }, [filters, updateCteSearch]);
  // Todos os filtros vão para o banco: a busca encontra o CT-e no período inteiro, mesmo
  // quando ele não está entre os exibidos. Só a transportadora sem CNPJ no XML é filtrada na tela.
  const cteSelectRequest = (f: Record<string, string>): Pick<CteSearchRequest, "carrierCnpj" | "branchCnpj" | "invoice"> => {
    const byInvoice = f["cte-invoice"] ?? "all";
    const link = f["cte-invoice-filter"] ?? "all";
    return {
      carrierCnpj: carrierFilterCnpj(f["cte-carrier"]),
      branchCnpj: data.branches.find((b) => b.id === f["cte-branch"])?.cnpj,
      invoice:
        byInvoice === "none"
          ? "without"
          : byInvoice !== "all"
            ? `n:${byInvoice}`
            : link === "with" || link === "without"
              ? link
              : undefined,
    };
  };
  const cteDraft: CteSearchRequest = {
    from: ctePeriod.from,
    to: ctePeriod.to,
    search: cteSearch.trim() || undefined,
    ...cteSelectRequest(filters),
  };
  // A tela abre com os últimos 15 dias; período e texto consultam ao clicar em Buscar (ou Enter).
  const searchCtes = () =>
    updateCteSearch((old) =>
      sameCteFilters(cteDraft, old.applied)
        ? { ...old, nonce: old.nonce + 1 }
        : { ...old, applied: cteDraft },
    );
  // Listas (transportadora, filial, fatura) consultam o banco assim que mudam.
  const setCteFilter = (id: string, value: string) => {
    const next = { ...filters, [id]: value };
    setFilters(next);
    updateCteSearch((old) => ({ ...old, applied: { ...old.applied, ...cteSelectRequest(next) } }));
  };
  const cteFiltersPending = !sameCteFilters(cteDraft, cteSearchState.applied);
  const invoiceIndex = useMemo<InvoiceKeyIndex>(() => {
    const numberById = new Map(data.invoices.map((i) => [i.id, i.number]));
    return data.items.flatMap((item) => {
      const invoice = numberById.get(item.invoice_id);
      return item.cte_key && invoice ? [{ key: item.cte_key, invoice }] : [];
    });
  }, [data.items, data.invoices]);
  // CT-es das faturas auditados pela tabela vigente (colunas Valor auditado e divergente).
  const invoiceKeys = useMemo(() => invoiceIndex.map((i) => i.key), [invoiceIndex]);
  // Correção de dados do CT-e (peso, cubagem, destino…), aplicada antes do cálculo.
  const corrections = useCteCorrections();
  const invoiceAudit = useInvoiceCteAudit(
    invoiceKeys,
    data,
    (view === "invoices" || view === "upload") && Boolean(user) && data.roles.length > 0,
    corrections.correct,
  );
  // Ajuste manual da auditoria (Ver CT-es › detalhe do CT-e), aplicado sobre o resultado da tabela.
  const adjustments = useCteAdjustments();
  const invoiceCtes = useMemo(
    () => ({
      error: invoiceAudit.error,
      byKey: invoiceAudit.byKey
        ? new Map(
            withCrossFindings([...invoiceAudit.byKey.values()].map(adjustments.apply), data).map((r) => [
              r.key,
              r,
            ]),
          )
        : null,
    }),
    [invoiceAudit.byKey, invoiceAudit.error, adjustments.apply, data],
  );
  // PPV: % de frete sobre a mercadoria de cada CT-e e da fatura (cadastro em Configurações).
  const ppv = usePpvRules();
  const ppvOf = (invoiceId: string) =>
    invoiceItemsPpv(
      data.items.filter((i) => i.invoice_id === invoiceId),
      invoiceCtes.byKey,
      ppv.rules,
      data.branches,
    );
  const auditOf = (invoice: { id: string; declared_total: number | null }) =>
    auditInvoice(
      invoice,
      data.items.filter((i) => i.invoice_id === invoice.id),
      invoiceCtes.byKey,
    );
  const filteredInvoices = data.invoices.filter((v) => v.number.toLowerCase().includes(invoiceFilter.toLowerCase()) && (!filters["inv-from"] || v.issued_on >= filters["inv-from"]) && (!filters["inv-to"] || v.issued_on <= filters["inv-to"]) && (!filters["inv-carrier"] || v.carrier_id === filters["inv-carrier"]) && (!filters["inv-branch"] || data.items.some((i) => i.invoice_id === v.id && i.branch_id === filters["inv-branch"])) && matchesInvoiceCteFilter(auditOf(v), filters["inv-status"] ?? "") && (!filters["inv-ppv"] || matchesPpvFilter(ppvOf(v.id).invoice, filters["inv-ppv"])));
  const cteSource = useCteList(
    cteSearchState.applied,
    cteSearchState.nonce,
    view === "ctes" && Boolean(user) && data.roles.length > 0 && ctes.length === 0,
    invoiceIndex,
  );
  const sourceCtes = useMemo(
    () =>
      ctes.length
        ? ctes
        : withCrossFindings(
            linkInvoices(cteSource.result?.records ?? [], data.items, data.invoices).map((record) =>
              adjustments.apply(auditCte(corrections.correct(record), data)),
            ),
            data,
          ),
    [ctes, cteSource.result, data, adjustments.apply, corrections.correct],
  );
  const cteCarrierOptions = carrierFilterOptions(sourceCtes, data.carriers);
  const cteRecords = sourceCtes.filter((record) => {
    const carrierFilter = filters["cte-carrier"] ?? "";
    return !carrierFilter.startsWith("nome:") || carrierFilterKey(record) === carrierFilter;
  });
  const cteCountText = (shown: number, result: { truncated: boolean; total: number | null }) => {
    const found = result.total ?? (result.truncated ? null : shown);
    if (!result.truncated) return `${shown.toLocaleString("pt-BR")} CT-e(s) encontrado(s) no período`;
    return `Mostrando os ${shown.toLocaleString("pt-BR")} mais recentes de ${found === null ? "mais de " + shown.toLocaleString("pt-BR") : found.toLocaleString("pt-BR")} encontrados · use a busca para achar um CT-e específico`;
  };
  const cteEmptyText = cteSource.loading
    ? "Consultando os CT-es importados…"
    : cteSource.error
      ? cteSource.error
      : cteSource.result
        ? cteSearchState.applied.search
          ? `Nenhum CT-e encontrado para "${cteSearchState.applied.search}" entre ${dateBrIso(cteSearchState.applied.from)} e ${dateBrIso(cteSearchState.applied.to)}. Confira o período e os filtros, ou importe o XML do CT-e.`
          : "Nenhum CT-e importado para os filtros. Use Importar XMLs de CT-e para trazer os XMLs autorizados."
        : !user
          ? "Entre para consultar os CT-es."
          : data.roles.length
            ? "Nenhum registro disponível."
            : "Acesso pendente de autorização do administrador.";
  const fillRuleForm = (values: Record<string, string>) =>
    window.setTimeout(() => {
      for (const [fieldId, value] of Object.entries(values)) {
        const element = document.getElementById(fieldId);
        if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement)
          element.value = value;
      }
      readRuleRequired();
    }, 0);
  const openRuleEditor = (versionId: string | null) => {
    const version = versionId ? data.versions.find((v) => v.id === versionId) : undefined;
    const form = version ? versionToForm(version) : null;
    setCommercialValues(form?.values ?? {});
    setRules(form?.rules ?? DEFAULT_RULES.map((r) => ({ ...r })));
    setFreightConfig(form?.config ?? DEFAULT_CONFIG);
    setBands(form?.bands ?? [{ weight: "", value: "" }]);
    const regions = version ? regionsFromVersion(version) : [];
    setRegionSlots(
      Object.fromEntries(regions.map((r) => [r.squareId, { values: r.values, bands: r.bands }])),
    );
    setRegionOrder(regions.map((r) => r.squareId));
    setActiveRegion("");
    setSavedSlots({
      "": slotKey({ values: form?.values ?? {}, bands: form?.bands ?? [] }),
      ...Object.fromEntries(regions.map((r) => [r.squareId, slotKey(r)])),
    });
    setEditingVersion(version?.id ?? null);
    setImportedMarks({});
    // A nova versão herda as listas TDA/TDE/TRT da versão de origem.
    const feeLists = feeListsFromConfig(version?.configuration);
    setTdaRows(tdaToRows(feeLists.tda));
    setTdeRows(tdeToRows(feeLists.tde));
    setTrtRows(trtToRows(feeLists.trt));
    setPrazoRows(leadTimesToRows(leadTimesFromConfig(version?.configuration)));
    setFilters((old) => ({ ...old, "rule-carrier": version?.carrier_id ?? "", "rule-square": version?.square_id ?? "" }));
    setTab("commercial");
    setHistoryNotice(null);
    setModal("modal-rule");
    const config =
      version && typeof version.configuration === "object" && !Array.isArray(version.configuration)
        ? (version.configuration as Record<string, unknown>)
        : {};
    fillRuleForm({
      "rule-edit-id": version?.id ?? "",
      "rule-carrier": version?.carrier_id ?? "",
      "rule-branch": version?.branch_id ?? "",
      "rule-destination": version?.destination ?? "",
      "rule-square": version?.square_id ?? "",
      "rule-mode": typeof config["mode"] === "string" ? config["mode"] : "Fracionado",
      "rule-min-goods": typeof config["min_goods"] === "number" ? String(config["min_goods"]) : "",
      "rule-notes": version?.notes ?? "",
      "rule-start": version?.valid_from ?? "",
      "rule-end": version?.valid_until ?? "",
    });
  };
  const onEnterNext = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target instanceof HTMLInputElement && ["checkbox", "radio", "file"].includes(target.type))
      return;
    event.preventDefault();
    const next = nextFocusable(target);
    if (next) {
      next.focus();
      if (next instanceof HTMLInputElement && next.type !== "checkbox") next.select();
    }
  };
  const setCommercial = (name: string, patch: Partial<{ value: string; na: boolean }>) =>
    setCommercialValues((old) => ({
      ...old,
      [name]: { value: old[name]?.value ?? "", na: old[name]?.na ?? false, ...patch },
    }));
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const stored = window.localStorage.getItem("ancora-theme");
    if (stored === "light" || stored === "dark" || stored === "system") setThemeMode(stored);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(media.matches);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  const chooseTheme = (mode: ThemeMode) => {
    setThemeMode(mode);
    window.localStorage.setItem("ancora-theme", mode);
  };
  const dark = themeMode === "dark" || (themeMode === "system" && systemDark);
  const [menuCollapsed, toggleMenu] = useMenuCollapsed();
  const [bands, setBands] = useState([{ weight: "", value: "" }]);
  const copySlot = (slot: RegionSlot): RegionSlot => ({
    values: Object.fromEntries(Object.entries(slot.values).map(([k, v]) => [k, { ...v }])),
    bands: slot.bands.map((b) => ({ ...b })),
  });
  /** Todas as regiões, incluindo a aba que está na tela. */
  const allRegionSlots = () => ({
    ...regionSlots,
    [activeRegion]: { values: commercialValues, bands },
  });
  const showRegion = (id: string, slots: Record<string, RegionSlot>) => {
    const slot = slots[id] ?? { values: {}, bands: [{ weight: "", value: "" }] };
    const { [id]: _shown, ...rest } = slots;
    setRegionSlots(rest);
    setCommercialValues(slot.values);
    setBands(slot.bands.length ? slot.bands : [{ weight: "", value: "" }]);
    setActiveRegion(id);
  };
  const selectRegion = (id: string) => {
    if (id !== activeRegion) showRegion(id, allRegionSlots());
  };
  const addRegion = (id: string) => {
    if (!id || regionOrder.includes(id)) return;
    const slots: Record<string, RegionSlot> = allRegionSlots();
    // A primeira praça recebe os valores que estavam na tela (não fica cópia no "Padrão":
    // valores gerais só existem se o usuário preencher). As seguintes começam com uma cópia.
    if (!regionOrder.length && activeRegion === "") {
      const empty = { values: {}, bands: [{ weight: "", value: "" }] };
      slots[""] = empty;
      setSavedSlots((old) => ({ ...old, "": slotKey(empty) }));
    }
    setRegionOrder((old) => [...old, id]);
    showRegion(id, { ...slots, [id]: copySlot({ values: commercialValues, bands }) });
  };
  const removeRegion = (id: string) => {
    if (!window.confirm("Remover esta praça da tabela? Os valores dela serão descartados ao salvar a tabela."))
      return;
    const { [id]: _removed, ...slots } = allRegionSlots();
    setRegionOrder((old) => old.filter((r) => r !== id));
    setSavedSlots(({ [id]: _gone, ...rest }) => rest);
    showRegion(activeRegion === id ? "" : activeRegion, slots);
  };
  /** Preenche o formulário com a leitura da tabela importada (sem gravar nada). */
  const applyImport = (plan: ImportPlan) => {
    const slots: Record<string, RegionSlot> = allRegionSlots();
    const order = [...regionOrder];
    const marks: typeof importedMarks = {};
    const fill = (id: string, values: ImportPlan["defaults"]["values"], newBands: RegionSlot["bands"]) => {
      const slot = slots[id] ?? { values: {}, bands: [] };
      const next: CommercialValues = { ...slot.values };
      for (const [name, v] of Object.entries(values)) {
        next[name] = { value: v.value, na: false };
        marks[`${id}|${name}`] = v;
      }
      slots[id] = { values: next, bands: newBands.length ? newBands.map((b) => ({ ...b })) : slot.bands };
    };
    const regionIds = Object.keys(plan.regions);
    for (const id of regionIds) if (!order.includes(id)) order.push(id);
    if (!order.length) fill("", plan.defaults.values, plan.defaults.bands);
    else {
      // Valores gerais valem para todas as praças; os da praça têm prioridade.
      for (const id of order) {
        const own = plan.regions[id];
        fill(id, { ...plan.defaults.values, ...(own?.values ?? {}) }, own?.bands.length ? own.bands : plan.defaults.bands);
      }
      if (!regionOrder.length && activeRegion === "") slots[""] = { values: {}, bands: [{ weight: "", value: "" }] };
      const single = document.getElementById("rule-square");
      if (single instanceof HTMLSelectElement) single.value = "";
    }
    setRegionOrder(order);
    setImportedMarks(marks);
    showRegion(order.length ? (regionIds[0] ?? order[0] ?? "") : "", slots);
    const count = Object.keys(marks).length;
    setMessage(`${count} valor(es) preenchido(s) pela importação${regionIds.length ? ` em ${order.length} praça(s)` : ""}. Confira os campos marcados como “Importado” e salve a tabela.`);
  };
  /** Abas com valores alterados desde o último "Salvar valores" ("" = Padrão). */
  const unsavedRegions = () => {
    const slots = allRegionSlots();
    return [...(showDefaultSlot() ? [""] : []), ...regionOrder].filter(
      (id) => savedSlots[id] !== slotKey(slots[id] ?? { values: {}, bands: [] }),
    );
  };
  /** Aba "Padrão": tabela sem praças, ou valores gerais antigos que ainda estão na tabela. */
  const showDefaultSlot = () =>
    !regionOrder.length ||
    activeRegion === "" ||
    hasProvidedValues((regionSlots[""] ?? { values: {} }).values);
  const saveRegion = () => {
    setSavedSlots((old) => ({ ...old, [activeRegion]: slotKey({ values: commercialValues, bands }) }));
    const name = activeRegion
      ? `da praça ${squareLabel(data.squares.find((sq) => sq.id === activeRegion) ?? { id: "", name: "removida", state: "" })}`
      : "padrão";
    setMessage(`Valores ${name} salvos na tabela. Para gravar a tabela, use Salvar tabela / nova versão.`);
  };
  const squareLabel = (sq: { id: string; name: string; state: string }) =>
    `${sq.name} · ${sq.state}${
      data.localities.some((l) => l.square_id === sq.id && l.name === GENERAL_LOCALITY)
        ? " (Geral)"
        : ""
    }`;
  const unavailable = () =>
    setMessage(
      "A conciliação depende da base original de CT-es e das regras de cálculo. Os cadastros e a importação estão disponíveis para usuários autorizados.",
    );
  const field = (id: string) => {
    const element = document.getElementById(id);
    return element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element.value.trim() : "";
  };
  async function persist(id: string) {
    setBusy(true);
    try {
      if (id === "save-carrier") {
        await save({ kind: "carrier", value: { id: field("carrier-edit-id") || undefined, legal_name: field("carrier-legal"), cnpj: field("carrier-cnpj"), display_name: field("carrier-short"), active: field("carrier-active") !== "Inativa" && field("carrier-active") !== "Inativo" } });
      } else if (id === "save-rule") {
        const tda = validateTda(tdaRows);
        const tde = validateTde(tdeRows);
        const trt = validateTrt(trtRows);
        const prazo = validateLeadTimes(prazoRows);
        const listError = ([["tda", "TDA", tda.errors], ["tde", "TDE", tde.errors], ["trt", "TRT", trt.errors], ["prazo", "de prazos de entrega", prazo.errors]] as [string, string, string[]][]).find(([, , errors]) => errors.length > 0);
        const badFormula = rules.find((r) => ruleFormulaError(r));
        if (badFormula) {
          setTab("calculation");
          setMessage(`Tabela não salva. Corrija a fórmula de ${badFormula.label}: ${ruleFormulaError(badFormula)}`);
          return;
        }
        if (listError) {
          setTab(listError[0]);
          setMessage(`Tabela não salva. Corrija a lista ${listError[1]}: ${listError[2].slice(0, 3).join(" ")}`);
          return;
        }
        const pendingRegions = regionOrder.length ? unsavedRegions() : [];
        if (
          pendingRegions.length &&
          !window.confirm(
            `Há valores alterados e não salvos em: ${pendingRegions
              .map((r) => (r ? data.squares.find((sq) => sq.id === r)?.name ?? "praça removida" : "Padrão"))
              .join(", ")}. Gravar a tabela com esses valores mesmo assim?`,
          )
        )
          return;
        // Tabela em edição com a transportadora trocada: pergunta se é uma tabela nova
        // (a de origem continua valendo) ou uma nova versão da mesma tabela.
        const sourceVersion = editingVersion ? data.versions.find((v) => v.id === editingVersion) : undefined;
        const targetCarrier = field("rule-carrier");
        const squareMap = new Map<string, string>();
        let asNewTable = false;
        let newTableNote = "";
        if (sourceVersion && targetCarrier && sourceVersion.carrier_id !== targetCarrier) {
          const carrierName = (carrierId: string) => {
            const c = data.carriers.find((x) => x.id === carrierId);
            return c?.display_name || c?.legal_name || "transportadora removida";
          };
          const usedSquares = regionOrder.length ? regionOrder : [field("rule-square")].filter(Boolean);
          const fromCarrier = data.carriers.find((c) => c.id === sourceVersion.carrier_id);
          const rename = carrierSquareRename([fromCarrier?.display_name ?? "", fromCarrier?.legal_name ?? ""], carrierName(targetCarrier));
          const plan = planSquareCopy(usedSquares, targetCarrier, data.squares, rename);
          const choice = await askSaveAsNew(carrierName(sourceVersion.carrier_id), carrierName(targetCarrier), plan.create.length);
          if (!choice) return;
          asNewTable = choice === "nova";
          if (asNewTable) {
            for (const [from, to] of plan.reuse) squareMap.set(from, to);
            for (const { square, name } of plan.create) {
              const localities = data.localities.filter((l) => l.square_id === square.id).map((l) => l.name);
              if (!localities.length) throw new Error(`A praça ${square.name} · ${square.state} não tem localidades para copiar. Ajuste a praça antes de salvar.`);
              squareMap.set(square.id, await saveSquare({ name, state: square.state, carrier_id: targetCarrier, localities }));
            }
            newTableNote = `Nova tabela salva para ${carrierName(targetCarrier)}. A tabela de ${carrierName(sourceVersion.carrier_id)} continua como estava.${
              plan.create.length ? ` ${plan.create.length} praça(s) criada(s) para ${carrierName(targetCarrier)} com as mesmas localidades.` : ""
            }`;
          }
        }
        const mapSquare = (squareId: string) => squareMap.get(squareId) ?? squareId;
        const slots = allRegionSlots();
        const base = slots[""] ?? { values: {}, bands: [] };
        const commercialRecord = commercialToRecord(base.values);
        const regions = regionsToRecord(
          regionOrder.map((squareId) => ({ ...(slots[squareId] ?? { values: {}, bands: [] }), squareId: mapSquare(squareId) })),
        );
        const calculation_rules = rules.map((r) => ruleToRecord(r, base.values));
        await save({ kind: "version", value: { carrier_id: field("rule-carrier"), branch_id: field("rule-branch"), square_id: regionOrder.length ? null : field("rule-square") ? mapSquare(field("rule-square")) : null, destination: field("rule-destination"), valid_from: field("rule-start"), valid_until: field("rule-end") || null, commercial: commercialRecord, calculation_rules, weight_bands: bandsToRecord(base.bands), regions, configuration: { max_freight: freightConfig.composicao === "maior", mode: field("rule-mode"), min_goods: field("rule-min-goods") ? Number(field("rule-min-goods")) : null, peso_considerado: freightConfig.peso, composicao: freightConfig.composicao, frete_minimo_sobre: freightConfig.minimoSobre, icms: freightConfig.icms, weight_integration: "faixa_peso_com_excedente", tda_list: tda.entries, tde_list: tde.entries, trt_list: trt.entries, prazo_list: prazo.entries }, notes: field("rule-notes"), previous_version_id: asNewTable ? null : field("rule-edit-id") || null } });
        if (asNewTable) {
          setMessage(newTableNote);
          setModal(null);
          return;
        }
      } else if (file) {
        const result = await importFile(file);
        setImportResult(result);
        const pending = result.missing.reduce((n, m) => n + m.numbers.length, 0);
        setMessage(
          `${result.count} fatura(s) importada(s) com ${result.ctes} CT-e(s) localizados nos XMLs.` +
            (pending ? ` ${pending} CT-e(s) ainda não importado(s) ficaram em destaque.` : ""),
        );
        setFile(null);
        setFilePreview(null);
        return;
      }
      setMessage(id === "save-rule" ? (editingVersion ? "Nova versão da tabela salva. A versão anterior foi preservada no histórico." : "Tabela salva.") : "Cadastro salvo.");
      setModal(null);
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  const money = (value: number | null) => value === null ? "Não informado" : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const emptyRow = (columns: number, text?: string) => <tr><td colSpan={columns} className="empty">{loading ? "Carregando registros…" : error || text || (user ? data.roles.length ? "Nenhum registro cadastrado." : "Acesso pendente de autorização do administrador." : "Entre para consultar os registros.")}</td></tr>;
  const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const squareNameOf = (squareId: string) =>
    data.squares.find((sq) => sq.id === squareId)?.name ?? "praça removida";
  const dateBr = (value: string) => {
    const [y, m, d] = value.split("-");
    return y && m && d ? `${d}/${m}/${y}` : value;
  };
  const close = () => {
    if (
      modal &&
      document.querySelector(`#${modal} input:not([type=hidden]):not([readonly])`) &&
      !window.confirm("Fechar o formulário? Os dados não salvos serão descartados.")
    )
      return;
    setModal(null);
  };
  // Lista de tabelas: só muda com os cadastros ou a pesquisa. Sem o memo, era remontada
  // (com regiões, versão e status de cada tabela) a cada tecla digitada no formulário.
  const ruleListBody = useMemo(() => {
        const list = currentVersions(data.versions).filter(
          (v) =>
            carrierMatches(data.carriers.find((c) => c.id === v.carrier_id), tableSearch) &&
            (!tableBranch || v.branch_id === tableBranch) &&
            (!tableSituation || tableStatus(v, todayBr(), squareNameOf).tone === tableSituation),
        );
        return (
          <tbody key="rule-list">
            {list.length
              ? list.map((v) => {
                  const carrier = data.carriers.find((c) => c.id === v.carrier_id);
                  const square = data.squares.find((sq) => sq.id === v.square_id);
                  const config = (v.configuration ?? {}) as Record<string, unknown>;
                  const commercialData = (v.commercial ?? {}) as Record<string, { value?: number | null }>;
                  const minFreight = commercialData["FRETE MÍNIMO"]?.value;
                  return (
                    <tr key={v.id}>
                      <td>
                        <b>{carrier?.display_name || carrier?.legal_name}</b>
                        <small className="cell-sub">{carrier?.cnpj}</small>
                      </td>
                      <td>
                        {(() => {
                          const perSquare = regionsFromVersion(v)
                            .map((r) => data.squares.find((sq) => sq.id === r.squareId)?.name)
                            .filter(Boolean);
                          if (!perSquare.length)
                            return square ? `${square.name} · ${square.state}` : "Todas";
                          return (
                            <>
                              Valores por praça ({perSquare.length})
                              <small className="cell-sub">{perSquare.join(", ")}</small>
                            </>
                          );
                        })()}
                      </td>
                      <td>
                        {dateBr(v.valid_from)} a {v.valid_until ? dateBr(v.valid_until) : "sem término"}
                      </td>
                      <td>{data.branches.find((b) => b.id === v.branch_id)?.name}</td>
                      <td>{v.destination || "—"}</td>
                      <td>{typeof config["min_goods"] === "number" ? money(config["min_goods"]) : "—"}</td>
                      <td>{typeof minFreight === "number" ? money(minFreight) : "—"}</td>
                      <td>v{versionNumber(data.versions, v.id)}</td>
                      <td>
                        {(() => {
                          const st = tableStatus(v, todayBr(), squareNameOf);
                          return <span className={`tag ${st.tone}`}>{st.label}</span>;
                        })()}
                      </td>
                      <td>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!canWrite}
                          onClick={() => openRuleEditor(v.id)}
                        >
                          <Pencil />
                          Editar
                        </Button>
                      </td>
                    </tr>
                  );
                })
              : emptyRow(10, tableSearch || tableBranch || tableSituation ? "Nenhuma tabela encontrada para os filtros." : undefined)}
          </tbody>
        );
    // emptyRow, openRuleEditor e squareNameOf só leem os cadastros (data) e setters estáveis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tableSearch, tableBranch, tableSituation, canWrite, loading, error, user]);
  function render(node: LayoutNode, key: string): ReactNode {
    if (typeof node === "string") {
      if (node.includes("Campos legados preservados")) return null;
      if (view === "ctes" && node.trim() === "Base ilustrativa")
        return "CT-es importados por XML · guardados por 6 meses";
      return node.replaceAll("Nenhum registro disponível. Base não conectada.", "Nenhum registro disponível.");
    }
    const { tag, attrs, children } = node;
    const id = String(attrs["id"] || "");
    const cls = String(attrs["class"] || "");
    if (cls === "topright") return null;
    if (["carrier-list", "square-list", "rule-list", "invoice-list", "upload-history", "rule-history-list"].includes(id)) {
      if (id === "carrier-list") return <tbody key={key}>{data.carriers.filter((c) => carrierMatches(c, tableSearch)).length ? data.carriers.filter((c) => carrierMatches(c, tableSearch)).map((c) => <tr key={c.id}><td>{c.legal_name}</td><td>{c.cnpj}</td><td>{c.display_name}</td><td>{c.created_at && !Number.isNaN(Date.parse(c.created_at)) ? new Date(c.created_at).toLocaleDateString("pt-BR") : "—"}</td><td>{c.active ? "Ativo" : "Inativo"}</td><td><Button variant="outline" disabled={!canWrite} onClick={() => { setModal("modal-carrier"); setTimeout(() => { for (const [id, value] of Object.entries({ "carrier-edit-id": c.id, "carrier-legal": c.legal_name, "carrier-cnpj": c.cnpj, "carrier-short": c.display_name, "carrier-active": c.active ? "Ativo" : "Inativo" })) { const e = document.getElementById(id); if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) e.value = value; } }, 0); }}>Editar</Button></td></tr>) : emptyRow(6, tableSearch ? "Nenhuma transportadora encontrada para a pesquisa." : undefined)}</tbody>;
      if (id === "square-list") return <tbody key={key}>{data.squares.length ? data.squares.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.state}</td><td>{s.code}</td><td>{s.notes}</td><td>Cadastrada</td><td>—</td></tr>) : emptyRow(6)}</tbody>;
      if (id === "rule-list") return ruleListBody;
      if (id === "rule-history-list") {
        const chain = editingVersion ? versionChain(data.versions, editingVersion) : [];
        return (
          <tbody key={key}>
            {historyNotice && (
              <tr>
                <td colSpan={6}>
                  <p className={`square-notice ${historyNotice.tone} history-notice`} role={historyNotice.tone === "error" ? "alert" : "status"}>{historyNotice.text}</p>
                </td>
              </tr>
            )}
            {chain.length
              ? chain.map((v, i) => (
                  <tr key={v.id}>
                    <td>v{chain.length - i}</td>
                    <td>
                      {dateBr(v.valid_from)} a {v.valid_until ? dateBr(v.valid_until) : "sem término"}
                    </td>
                    <td>{new Date(v.created_at).toLocaleString("pt-BR")}</td>
                    <td>Transportes</td>
                    <td>
                      {v.notes ||
                        (i === 0
                          ? tableStatus(v, todayBr(), squareNameOf).label
                          : `Substituída pela v${chain.length - i + 1}`)}
                    </td>
                    <td className="history-actions">
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        className="square-delete"
                        disabled={!canWrite || i === 0 || deletingVersion !== null}
                        title={i === 0 ? "Versão atual da tabela (a que está aberta): só as versões antigas podem ser excluídas." : `Excluir a v${chain.length - i}`}
                        aria-label={`Excluir versão v${chain.length - i}`}
                        onClick={() => void removeVersion(v, `v${chain.length - i}`)}
                      >
                        <Trash2 />
                        {deletingVersion === v.id ? "Excluindo…" : "Excluir"}
                      </Button>
                    </td>
                  </tr>
                ))
              : emptyRow(6, "Tabela nova: ainda não há versões anteriores.")}
          </tbody>
        );
      }
      const itemsOf = (invoiceId: string) => data.items.filter((i) => i.invoice_id === invoiceId);
      const bills = filteredInvoices;
      return (
        <tbody key={key}>
          {bills.length
            ? bills.map((v) => {
                const items = itemsOf(v.id);
                const summary = auditOf(v);
                const carrier = data.carriers.find((c) => c.id === v.carrier_id)?.legal_name;
                const branches = [...new Set(items.map((i) => data.branches.find((b) => b.id === i.branch_id)?.name).filter(Boolean))].join(", ") || (summary.waiting ? "Aguardando CT-es" : "—");
                const cells = id === "upload-history" ? [v.number, carrier, branches, dateBr(v.issued_on)] : [v.number, dateBr(v.issued_on), carrier, branches];
                return (
                  <tr key={v.id} className={summary.waiting ? "invoice-waiting" : summary.missing.length + summary.ambiguous.length ? "invoice-has-missing" : undefined}>
                    {cells.map((text, index) => <td key={index}>{text}</td>)}
                    <td><InvoiceCteCount summary={summary} /></td>
                    <td>
                      {summary.invoiceValue === null ? "Não informado" : money(summary.invoiceValue)}
                      {summary.invoiceValuePartial && summary.invoiceValue !== null && <small className="muted-note invoice-block-note">soma dos CT-es localizados</small>}
                    </td>
                    {id === "invoice-list" && <td><AuditedValue audit={summary} /></td>}
                    {id === "invoice-list" && <td><DivergentValue audit={summary} /></td>}
                    {id === "invoice-list" && (
                      <td>
                        <InvoicePpvCell
                          result={ppvOf(v.id).invoice}
                          available={ppv.available}
                          loading={summary.loading || ppv.loading}
                        />
                      </td>
                    )}
                    <td><InvoiceSituation audit={summary} /></td>
                    <td>
                      <span className="invoice-actions">
                        <Button type="button" variant="outline" size="sm" onClick={() => setOpenInvoiceId(v.id)}>Ver CT-es</Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="square-delete"
                          disabled={!canWrite || deletingInvoice !== null}
                          title={canWrite ? "Excluir a fatura lançada errada para importá-la de novo" : "Seu perfil não pode excluir faturas"}
                          aria-label={`Excluir fatura ${v.number}`}
                          onClick={() => void removeInvoice(v, carrier ?? "", items.length)}
                        >
                          <Trash2 />
                          {deletingInvoice === v.id ? "Excluindo…" : "Excluir"}
                        </Button>
                      </span>
                    </td>
                  </tr>
                );
              })
            : emptyRow(id === "invoice-list" ? 11 : 8, filters["inv-status"] || filters["inv-ppv"] ? "Nenhuma fatura nesta situação." : undefined)}
        </tbody>
      );
    }
    if (id === "cte-invoice-filter" || id === "cte-invoice") {
      const options =
        id === "cte-invoice-filter"
          ? [
              { value: "all", label: "Todos os CT-es" },
              { value: "with", label: "Somente com fatura" },
              { value: "without", label: "Somente sem fatura" },
            ]
          : [
              { value: "all", label: "Todas as faturas" },
              { value: "none", label: "Sem fatura" },
              ...[...new Set(data.invoices.map((i) => i.number))].map((n) => ({ value: n, label: n })),
            ];
      return (
        <select
          key={key}
          id={id}
          value={filters[id] ?? "all"}
          onChange={(e) => setCteFilter(id, e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    if (id === "cte-from" || id === "cte-to")
      return (
        <input
          key={key}
          type="date"
          id={id}
          value={id === "cte-from" ? ctePeriod.from : ctePeriod.to}
          onChange={(e) => {
            const value = e.target.value;
            if (value)
              setCtePeriod((old) => ({ ...old, [id === "cte-from" ? "from" : "to"]: value }));
          }}
        />
      );
    if (id === "cte-search")
      return (
        <input
          key={key}
          id={id}
          type="search"
          placeholder="Nº do CT-e (um ou vários), chave, CNPJ ou nome"
          maxLength={80}
          value={cteSearch}
          onChange={(e) => setCteSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            if (!cteSource.loading) searchCtes();
          }}
        />
      );
    if (id === "cte-count")
      return (
        <span key={key} className="cte-search-actions">
          <Button
            type="button"
            variant="approved"
            size="approved"
            className="btn btn-primary"
            id="cte-search-button"
            onClick={searchCtes}
            disabled={cteSource.loading || !user || !data.roles.length}
          >
            <Search aria-hidden="true" />
            {cteSource.loading ? "Buscando…" : "Buscar"}
          </Button>
          <span className="filter-meta" id={id} role="status">
            {cteSource.loading
              ? "Consultando os CT-es importados…"
              : cteFiltersPending
                ? "Filtros alterados · clique em Buscar"
                : cteSource.result
                  ? cteCountText(cteRecords.length, cteSource.result)
                  : ""}
          </span>
        </span>
      );
    if (id === "cte-import-slot")
      return <CteImportButton key={key} canWrite={canWrite} onImported={cteSource.refresh} />;
    // Barra de filtros: o botão "Limpar filtros" volta ao padrão (o período dos CT-es fica).
    if (cls === "filters" && (view === "invoices" || view === "ctes")) {
      const clear = () => {
        if (view === "invoices") {
          setInvoiceFilter("");
          setFilters((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !k.startsWith("inv-"))));
        } else {
          const next = Object.fromEntries(Object.entries(filters).filter(([k]) => !k.startsWith("cte-")));
          setFilters(next);
          setCteSearch("");
          updateCteSearch((old) => ({ ...old, applied: { ...old.applied, ...cteSelectRequest(next), search: undefined } }));
        }
        setFilterReset((n) => n + 1);
      };
      return (
        <div key={`${key}-${filterReset}`} className="filters">
          {children.map((c, i) => render(c, `${key}-${i}`))}
          <button type="button" className="link-btn filters-clear" onClick={clear}>
            Limpar filtros
          </button>
        </div>
      );
    }
    if (["inv-count", "inv-ok", "inv-issues", "inv-value"].includes(id)) {
      const audits = filteredInvoices.map(auditOf);
      const value =
        id === "inv-count"
          ? audits.length.toLocaleString("pt-BR")
          : id === "inv-ok"
            ? audits.filter((a) => a.correct).length.toLocaleString("pt-BR")
            : id === "inv-issues"
              ? audits.filter((a) => a.alerts > 0).length.toLocaleString("pt-BR")
              : money(audits.reduce((t, a) => t + (a.invoiceValue ?? 0), 0));
      return (
        <div key={key} className="kpi-val" id={id}>
          {data.invoices.length || !loading ? value : "—"}
        </div>
      );
    }
    if (["cte-kpi-total", "cte-kpi-linked", "cte-kpi-open", "cte-kpi-alert"].includes(id)) {
      const value = !cteSource.result && !ctes.length
        ? "—"
        : id === "cte-kpi-total"
          ? cteRecords.length
          : id === "cte-kpi-linked"
            ? cteRecords.filter((r) => r.invoice).length
            : id === "cte-kpi-open"
              ? cteRecords.filter((r) => !r.invoice).length
              : cteRecords.filter((r) => r.auditOutcome === "acima" || r.auditOutcome === "abaixo")
                  .length;
      return (
        <div key={key} className="kpi-val" id={id}>
          {typeof value === "number" ? value.toLocaleString("pt-BR") : value}
        </div>
      );
    }
    if (id === "cte-carrier")
      return (
        <select
          key={key}
          id={id}
          value={filters[id] ?? ""}
          onChange={(e) => setCteFilter(id, e.target.value)}
        >
          <option value="">Todas</option>
          {cteCarrierOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {filters[id] && !cteCarrierOptions.some((o) => o.value === filters[id]) && (
            <option value={filters[id]}>Transportadora sem CT-e no resultado</option>
          )}
        </select>
      );
    if (tag === "select" && (id.endsWith("-carrier") || id.endsWith("-branch") || id === "rule-square")) {
      const entries = id.endsWith("-carrier")
        ? data.carriers.map((c) => ({ id: c.id, name: c.legal_name }))
        : id.endsWith("-branch")
          ? data.branches
          : data.squares
              .filter((sq) => !filters["rule-carrier"] || !sq.carrier_id || sq.carrier_id === filters["rule-carrier"])
              .map((sq) => ({
                id: sq.id,
                name: `${sq.name} · ${sq.state}${
                  data.localities.some((l) => l.square_id === sq.id && l.name === GENERAL_LOCALITY)
                    ? " (Geral)"
                    : ""
                }`,
              }));
      const perSquare = id === "rule-square" && regionOrder.length > 0;
      return <select key={key} id={id} defaultValue={id.startsWith("cte-") ? filters[id] ?? "" : undefined} required={Boolean(attrs["required"] !== undefined)} disabled={perSquare} title={perSquare ? "Tabela com valores por praça: atende todas as praças adicionadas nos componentes comerciais." : undefined} onChange={(e) => (id.startsWith("cte-") ? setCteFilter(id, e.target.value) : setFilters((old) => ({ ...old, [id]: e.target.value })))}><option value="">{perSquare ? "Valores por praça (ver componentes comerciais)" : id === "rule-square" ? "Todas as praças" : id.startsWith("rule-") ? "Selecionar" : "Todos"}</option>{entries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>;
    }
    if (tag === "body")
      return (
        <div key={key} className={`app dash ${dark ? "theme-dark" : ""} ${menuCollapsed ? "menu-recolhido" : ""}`} onKeyDown={onEnterNext}>
          {children.map((c, i) => render(c, `${key}-${i}`))}
          <InvoiceCtesDialog
            invoice={data.invoices.find((v) => v.id === openInvoiceId) ?? null}
            items={data.items.filter((i) => i.invoice_id === openInvoiceId)}
            carrier={data.carriers.find((c) => c.id === data.invoices.find((v) => v.id === openInvoiceId)?.carrier_id)?.legal_name ?? ""}
            auditedByKey={invoiceCtes.byKey}
            ppv={openInvoiceId && ppv.available ? ppvOf(openInvoiceId) : null}
            onOpenCte={setSelectedCte}
            onClose={() => setOpenInvoiceId(null)}
          />
          <CteDetails record={selectedCte} onClose={() => setSelectedCte(null)} allowAdjust={openInvoiceId !== null} allowCorrect />
          <HelpTooltipHost />
          {saveAsNew && (
            <SaveAsNewTableDialog
              from={saveAsNew.from}
              to={saveAsNew.to}
              squaresToCopy={saveAsNew.squaresToCopy}
              onChoose={(choice) => {
                saveAsNew.resolve(choice);
                setSaveAsNew(null);
              }}
            />
          )}
          {message && (
            <div role="status" className="audit-status" onClick={() => setMessage("")}>
              {message}
            </div>
          )}
        </div>
      );
    if (cls.split(" ").includes("view") && id !== `view-${view}`) return null;
    if (id === "view-overview")
      return (
        <section key={key} className="view active" id={id}>
          <Overview onOpenCte={setSelectedCte} />
        </section>
      );
    if (id === "view-upload") {
      const historyPanel = children.find(
        (c) => typeof c !== "string" && String(c.attrs["class"] ?? "").includes("table-panel"),
      );
      return (
        <section key={key} className="view active" id={id}>
          <InvoiceImport history={historyPanel ? render(historyPanel, `${key}-history`) : null} />
        </section>
      );
    }
    if (id === "view-alerts")
      return (
        <section key={key} className="view active" id={id}>
          <AlertCenter onOpenCte={setSelectedCte} />
        </section>
      );
    if (cls === "modal-back" && modal !== id) return null;
    if (cls === "content" && view === "bid")
      return (
        <div key={key} className="content">
          <SectionErrorBoundary name="BID">
            <BidWorkspace />
          </SectionErrorBoundary>
        </div>
      );
    if (cls === "content" && view === "saving")
      return (
        <div key={key} className="content">
          <SectionErrorBoundary name="Saving">
            <SavingWorkspace />
          </SectionErrorBoundary>
        </div>
      );
    if (cls === "content" && view === "settings")
      return (
        <div key={key} className="content">
          <AuditSettings onCarrier={() => setModal("modal-carrier")} />
        </div>
      );
    // Condições / tabelas cadastradas: mesma rolagem da relação de CT-es (topo e rodapé).
    if (cls === "table-wrap" && view === "tables" && hasId(node, "rule-list"))
      return (
        <DualScroll key={key} className={cls}>
          {children.map((c, i) => render(c, `${key}-${i}`))}
        </DualScroll>
      );
    if (id === "cte-table-wrap")
      return (
        <DualScroll key={key} className={cls}>
          {children.map((c, i) => render(c, `${key}-${i}`))}
        </DualScroll>
      );
    if (id === "cte-list")
      return (
        <CteRows
          key={key}
          records={cteRecords}
          onSelect={setSelectedCte}
          emptyText={cteEmptyText}
        />
      );
    if (cls === "sidebar")
      return (
        <DashRail
          key={key}
          view={view}
          collapsed={menuCollapsed}
          onToggle={toggleMenu}
          themeMode={themeMode}
          onTheme={chooseTheme}
        />
      );
    if (cls === "topbar") return <DashTopo key={key} updatedAt={updatedAt} loading={loading} />;
    if (id === "crumb-current") return <b key={key}>{names[view]}</b>;
    if (cls === "brand" || cls === "nav-label") return null;
    if (cls === "kpi-label") {
      const Icon = kpiIcon(textOf(node));
      return (
        <div key={key} className="kpi-label">
          <Icon aria-hidden="true" />
          {children.map((c, i) => render(c, `${key}-${i}`))}
          {helpOf(node)}
        </div>
      );
    }
    if (cls === "panel-head") {
      const titleNode = findClass(node, "panel-title");
      const { Icon, tone } = panelIcon(titleNode ? textOf(titleNode) : "");
      const [first, ...rest] = children;
      return (
        <div key={key} className="panel-head">
          <div className="panel-head-main">
            <span className={`panel-icon ${tone}`} aria-hidden="true">
              <Icon />
            </span>
            {first !== undefined && render(first, `${key}-0`)}
          </div>
          {rest.map((c, i) => render(c, `${key}-${i + 1}`))}
        </div>
      );
    }
    if (tag === "button" && attrs["data-view"] === "upload") return null;
    if (cls === "nav-ico" || id === "toast") return null;
    if (cls === "editor-tabs") {
      const filledBands = bands.some((b) => b.weight.trim() && b.value.trim());
      const commercialFilled = Object.values(commercialValues).some((v) => v && !v.na && v.value.trim());
      const status: Record<string, "ok" | "req" | "opc"> = {
        commercial: ruleRequired.carrier && ruleRequired.branch && (commercialFilled || filledBands) ? "ok" : "req",
        calculation: "ok",
        history: ruleRequired.start ? "ok" : "req",
        squares: regionOrder.length ? "ok" : "opc",
        tda: tdaRows.length ? "ok" : "opc",
        tde: tdeRows.length ? "ok" : "opc",
        trt: trtRows.length ? "ok" : "opc",
        prazo: prazoRows.length ? "ok" : "opc",
      };
      const TITLES: Record<string, string> = {
        commercial: "Transportadora, filial, componentes comerciais e faixas de peso. Obrigatório.",
        calculation: "Como cada componente entra no cálculo. Já vem configurado; mude só se a tabela pedir.",
        history: "Início da vigência (obrigatório), fim e histórico de versões.",
        squares: "Valores diferentes por região (capital, interior…). Opcional.",
        tda: "Taxa de difícil acesso por cidade ou faixa de CEP. Opcional.",
        tde: "Taxa de dificuldade de entrega por CNPJ do destinatário. Opcional.",
        trt: "Taxa de restrição de trânsito por cidade ou faixa de CEP. Opcional.",
        prazo: "Prazo de entrega por destino; usado no BID e nos atrasos. Opcional.",
      };
      return (
        <nav key={key} className="editor-tabs editor-side" aria-label="Guias da tabela de frete">
          {node.children?.map((child, i) => {
            if (!child || typeof child === "string") return null;
            const tabId = String(child.attrs?.["data-editor-tab"] ?? "");
            const label = String(child.children?.[0] ?? "").replace(/^\d+\.\s*/, "");
            const st = status[tabId] ?? "opc";
            return (
              <button
                key={tabId}
                type="button"
                className={`editor-tab ${tab === tabId ? "active" : ""}`}
                aria-current={tab === tabId ? "step" : undefined}
                title={TITLES[tabId]}
                onClick={() => setTab(tabId)}
              >
                <i>{i + 1}</i>
                <span>{label}</span>
                <em className={`st-${st}`}>{st === "ok" ? "✓" : st === "req" ? "falta" : "opcional"}</em>
              </button>
            );
          })}
        </nav>
      );
    }
    if (id === "commercial-components")
      return (
        <Fragment key={key}>
        <TableImport
          disabled={!canWrite}
          squares={data.squares.filter((sq) => sq.carrier_id === filters["rule-carrier"])}
          onApply={applyImport}
        />
        <RegionBar
          regions={regionOrder}
          active={activeRegion}
          canWrite={canWrite}
          squares={data.squares
            .filter((sq) => sq.carrier_id === filters["rule-carrier"] || regionOrder.includes(sq.id))
            .map((sq) => ({ id: sq.id, label: squareLabel(sq) }))}
          unsaved={unsavedRegions()}
          showDefault={showDefaultSlot()}
          onSelect={selectRegion}
          onAdd={(squareId) => {
            addRegion(squareId);
            // Tabela com valores por praça atende todas as praças: sem praça única no cabeçalho.
            const single = document.getElementById("rule-square");
            if (single instanceof HTMLSelectElement) single.value = "";
          }}
          onRemove={removeRegion}
          onSave={saveRegion}
        />
        {COMMERCIAL_GROUPS.map((group) => (
        <div className="comm-group" key={group.title}>
        <h5 className="comm-group-title">{group.title}</h5>
        <div className="comm-grid">
          {group.fields.map((name) => {
            const i = commercial.indexOf(name);
            if (name === TAC_FIXED_FIELD) return null;
            if (name === TAC_PERCENT_FIELD)
              return (
                <TacCommercialCard
                  key="tac"
                  values={commercialValues}
                  setCommercial={setCommercial}
                />
              );
            const item = commercialValues[name];
            // Campo em branco = taxa não aplicável (não precisa marcar nada).
            const blank = !item || item.na || item.value.trim() === "";
            const mark = importedMarks[`${activeRegion}|${name}`];
            const imported = mark && !blank && mark.value === item.value ? mark : null;
            return (
              <div className={`comm-card ${blank ? "is-na" : ""} ${imported ? "is-imported" : ""}`} key={name}>
                <div className="comm-head">
                  <label className="comm-name" htmlFor={`commercial-${i}`}>
                    {name}
                  </label>
                  <Help text={helpFor(name)} />
                  {imported && (
                    <span className="imp-tag" title={`${imported.source}${imported.note ? ` · ${imported.note}` : ""}`}>
                      Importado
                    </span>
                  )}
                </div>
                <div className="comm-input">
                  <input
                    id={`commercial-${i}`}
                    type="number"
                    min="0"
                    step="0.0001"
                    placeholder="não aplicável"
                    value={item?.na ? "" : (item?.value ?? "")}
                    onChange={(e) => setCommercial(name, { value: e.target.value, na: false })}
                  />
                  <span className="comm-suffix" title={fieldUnit(name)}>
                    {unitSuffix(name)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        </div>
        ))}
        </Fragment>
      );
    if (id === "weightRows")
      return (
        <tbody key={key}>
          {bands.map((row, i) => (
            <tr key={i}>
              {(["weight", "value"] as const).map((field) => (
                <td key={field}>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`${field === "weight" ? "Peso até" : "Valor do frete"} ${i + 1}`}
                    value={row[field]}
                    onChange={(e) =>
                      setBands((previous) => {
                        const next = previous.map((r, j) =>
                          j === i ? { ...r, [field]: e.target.value } : r,
                        );
                        const last = next.at(-1);
                        return last?.weight && last.value
                          ? [...next, { weight: "", value: "" }]
                          : next;
                      })
                    }
                  />
                </td>
              ))}
              <td>
                <Button
                  variant="approved"
                  size="approved"
                  title="Excluir faixa"
                  aria-label={`Excluir faixa ${i + 1}`}
                  onClick={() =>
                    setBands((prev) =>
                      prev.length === 1
                        ? [{ weight: "", value: "" }]
                        : prev.filter((_, j) => i !== j),
                    )
                  }
                >
                  <X />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      );
    if (cls === "table-extra")
      return (
        <div key={key} className="table-search">
          <div className="field">
            <label htmlFor="table-branch-filter">
              Filial
              <Help text="Filial Rede ANCORA de origem da tabela." />
            </label>
            <select id="table-branch-filter" value={tableBranch} onChange={(e) => setTableBranch(e.target.value)}>
              <option value="">Todas</option>
              {data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="table-situation-filter">
              Situação
              <Help text={helpFor("Situação")} />
            </label>
            <select
              id="table-situation-filter"
              value={tableSituation}
              onChange={(e) => setTableSituation(e.target.value as typeof tableSituation)}
            >
              <option value="">Todas</option>
              <option value="green">Vigentes</option>
              <option value="gray">Futuras</option>
              <option value="amber">Vencidas</option>
              <option value="red">Sem valores</option>
            </select>
          </div>
          <label className="search-field">
            <Search aria-hidden="true" />
            <input
              type="search"
              aria-label="Pesquisar transportadora"
              placeholder="Pesquisar transportadora pelo nome, parte do nome ou CNPJ"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
            />
          </label>
          {tableSearch && (
            <span className="small-note">
              {data.carriers.filter((c) => carrierMatches(c, tableSearch)).length} transportadora(s) ·{" "}
              {
                currentVersions(data.versions).filter((v) =>
                  carrierMatches(data.carriers.find((c) => c.id === v.carrier_id), tableSearch),
                ).length
              }{" "}
              tabela(s)
            </span>
          )}
        </div>
      );
    if (id === "rule-modal-title")
      return (
        <span key={key} id={id}>
          {editingVersion ? "Editar tabela de frete" : "Cadastrar tabela de frete"}
        </span>
      );
    if (id === "current-version")
      return (
        <b key={key} id={id}>
          {editingVersion
            ? `Nova versão (v${versionNumber(data.versions, editingVersion) + 1})`
            : "Primeira versão"}
        </b>
      );
    if (id === "current-changed") {
      const version = data.versions.find((v) => v.id === editingVersion);
      return (
        <b key={key} id={id}>
          {version ? new Date(version.created_at).toLocaleString("pt-BR") : "—"}
        </b>
      );
    }
    if (id === "editor-squares")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "squares" ? "active" : ""}`}>
          <SquareEditor
            carrierId={filters["rule-carrier"] ?? ""}
            tableSquareIds={[...regionOrder, filters["rule-square"] ?? ""]}
          />
        </div>
      );
    if (id === "editor-tda")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "tda" ? "active" : ""}`}>
          <FeeListsEditor kind="tda" rows={tdaRows} onChange={setTdaRows} canWrite={canWrite} />
        </div>
      );
    if (id === "editor-tde")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "tde" ? "active" : ""}`}>
          <FeeListsEditor kind="tde" rows={tdeRows} onChange={setTdeRows} canWrite={canWrite} />
        </div>
      );
    if (id === "editor-trt")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "trt" ? "active" : ""}`}>
          <FeeListsEditor kind="trt" rows={trtRows} onChange={setTrtRows} canWrite={canWrite} />
        </div>
      );
    if (id === "editor-prazo")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "prazo" ? "active" : ""}`}>
          <FeeListsEditor kind="prazo" rows={prazoRows} onChange={setPrazoRows} canWrite={canWrite} />
        </div>
      );
    if (id === "editor-calculation")
      return (
        <div key={key} id={id} className={`editor-pane ${tab === "calculation" ? "active" : ""}`}>
          <CalcRulesEditor
            values={commercialValues}
            bands={bands}
            rules={rules}
            onRulesChange={setRules}
            config={freightConfig}
            onConfigChange={setFreightConfig}
            canWrite={canWrite}
          />
        </div>
      );
    if (
      cls === "field" &&
      children.some((c) => typeof c !== "string" && c.attrs["id"] === "weight-integration")
    )
      return null;
    if (cls === "chart")
      return (
        <div className="empty-chart" key={key}>
          Nenhum dado disponível no período.
        </div>
      );
    const props: Record<string, unknown> = { key };
    for (const [name, value] of Object.entries(attrs)) {
      if (name === "class") props["className"] = value;
      else if (name === "value") props["defaultValue"] = value;
      else if (name === "readonly") props["readOnly"] = true;
      else if (name === "maxlength") props["maxLength"] = Number(value);
      else if (name === "colspan") props["colSpan"] = Number(value);
      else if (["required", "disabled", "hidden"].includes(name)) props[name] = true;
      else if (name !== "style") props[name] = value;
    }
    if (cls.split(" ").includes("view")) props["className"] = "view active";
    if (cls === "modal-back") {
      props["className"] = "modal-back open";
      props["role"] = "dialog";
      props["aria-modal"] = true;
      props["aria-label"] =
        id === "modal-rule" ? "Cadastrar tabela de frete" : "Cadastrar transportadora";
    }
    if (cls.split(" ").includes("editor-pane"))
      props["className"] = `editor-pane ${id === `editor-${tab}` ? "active" : ""}`;
    if (id === "inv-ppv")
      return (
        <select key={key} id={id} value={filters[id] ?? ""} disabled={!ppv.available} title={ppv.available ? undefined : "Cadastre o PPV em Configurações › Parametrizações"} onChange={(e) => setFilters((old) => ({ ...old, [id]: e.target.value }))}>
          <option value="">Todas</option>
          <option value="ppv-acima">Fatura acima do PPV</option>
          <option value="ppv-cte-acima">Com CT-e acima do PPV</option>
          <option value="ppv-dentro">Fatura dentro do PPV</option>
        </select>
      );
    if (id === "inv-status")
      return (
        <select key={key} id={id} value={filters[id] ?? ""} onChange={(e) => setFilters((old) => ({ ...old, [id]: e.target.value }))}>
          {INVOICE_CTE_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    if (id === "inv-number") { props["value"] = invoiceFilter; props["onChange"] = (e: React.ChangeEvent<HTMLInputElement>) => setInvoiceFilter(e.target.value); }
    if (id === "inv-from" || id === "inv-to") { delete props["defaultValue"]; props["onChange"] = (e: React.ChangeEvent<HTMLInputElement>) => setFilters((old) => ({ ...old, [id]: e.target.value })); }
    if (tag === "label") {
      if (!props["htmlFor"]) {
        const child = children.find(
          (c) => typeof c !== "string" && ["input", "select", "textarea"].includes(c.tag),
        );
        if (child && typeof child !== "string") props["htmlFor"] = child.attrs["id"];
      }
      const parentChildren = children;
      // O "?" vai logo depois do texto do rótulo, antes do campo.
      const firstField = parentChildren.findIndex((c) => typeof c !== "string");
      const rendered = parentChildren.map((c, i) => render(c, `${key}-${i}`));
      const help = helpOf(node);
      if (help) rendered.splice(firstField < 0 ? rendered.length : firstField, 0, <Fragment key="help">{help}</Fragment>);
      return createElement(tag, props, rendered);
    }
    if (tag === "input" && attrs["type"] === "file")
      props["onChange"] = (e: React.ChangeEvent<HTMLInputElement>) => {
        const chosen = e.target.files?.[0] || null;
        setFile(chosen);
        setFilePreview(chosen ? { ok: true, text: "Lendo a planilha…" } : null);
        if (chosen) void previewInvoiceFile(chosen).then(setFilePreview);
        e.target.value = "";
      };
    if (id === "file-box" && !file && importResult)
      return <InvoiceImportSummary key={key} result={importResult} onClose={() => setImportResult(null)} />;
    if (id === "file-box") props["className"] = `file-box ${file ? "show" : ""}`;
    if (id === "file-name") return <b key={key}>{file?.name}</b>;
    if (id === "validation")
      return (
        <div key={key} className={`validation ${filePreview && !filePreview.ok ? "bad" : ""}`}>
          {file ? (filePreview?.text ?? "Lendo a planilha…") : "Aguardando leitura do arquivo."}
        </div>
      );
    if (tag === "form") props["onSubmit"] = (e: React.FormEvent) => e.preventDefault();
    if (tag === "button") {
      const target = String(attrs["data-view"] || attrs["data-goto"] || "");
      if (target && target in destinations) {
        const v = target as AuditView;
        const Icon = icons[v];
        return (
          <Button
            key={key}
            variant="approved"
            size="approved"
            className={`${cls
              .split(" ")
              .filter((name) => name !== "active")
              .join(" ")} ${attrs["data-view"] && view === v ? "active" : ""}`}
            asChild
          >
            <Link to={destinations[v]} title={names[v]}>
              {attrs["data-view"] && <Icon />}
              {children.map((c, i) => render(c, `${key}-${i}`))}
            </Link>
          </Button>
        );
      }
      let action = unavailable;
      if (id === "add-carrier") action = () => setModal("modal-carrier");
      if (["save-rule", "save-carrier", "process-invoice"].includes(id)) action = () => { void persist(id); };
      if (id === "add-rule") action = () => openRuleEditor(null);
      if (cls === "close" || children.includes("Cancelar") || children.includes("Fechar"))
        action = close;
      if (id === "download-template") action = downloadTemplate;
      if (id === "choose-file") action = () => document.getElementById("invoice-file")?.click();
      if (id === "remove-file")
        action = () => {
          setFile(null);
          setFilePreview(null);
        };
      if (id === "ov-clear")
        action = () => {
          document.querySelectorAll("#view-overview .filters input").forEach((e) => {
            if (e instanceof HTMLInputElement) e.value = "";
          });
          document.querySelectorAll("#view-overview .filters select").forEach((e) => {
            if (e instanceof HTMLSelectElement) e.selectedIndex = 0;
          });
        };
      if (attrs["data-editor-tab"]) action = () => setTab(String(attrs["data-editor-tab"]));
      if (children.some((c) => typeof c === "string" && c.includes("Adicionar faixa")))
        action = () => setBands((prev) => [...prev, { weight: "", value: "" }]);
      const saving = ["save-rule", "save-carrier", "process-invoice"].includes(id);
      return (
        <Button
          {...props}
          key={key}
          variant="approved"
          size="approved"
          type="button"
          disabled={saving ? busy || !canWrite || (id === "process-invoice" && (!file || filePreview?.ok === false)) : Boolean(props["disabled"])}
          title={saving && !canWrite ? "Entre com um perfil autorizado para salvar" : undefined}
          className={`${attrs["data-editor-tab"] ? cls.replace(/\bactive\b/, "").trim() : cls} ${attrs["data-editor-tab"] === tab ? "active" : ""}`}
          onClick={action}
        >
          {cls === "close" ? (
            <X />
          ) : (
            children.map((c, i) =>
              render(typeof c === "string" ? (id === "process-invoice" ? busy ? "Importando…" : "Importar faturas" : c.replace(/^[⇩＋⇧]\s*/, "")) : c, `${key}-${i}`),
            )
          )}
          {id.includes("export") && <Download />}
          {id === "add-rule" && <Plus />}
        </Button>
      );
    }
    if (tag === "th" || cls === "panel-title") {
      const help = helpOf(node);
      if (help) return createElement(tag, props, ...children.map((c, i) => render(c, `${key}-${i}`)), help);
    }
    return createElement(tag, props, ...children.map((c, i) => render(c, `${key}-${i}`)));
  }
  return <>{render(layout as LayoutNode, "layout")}</>;
}
