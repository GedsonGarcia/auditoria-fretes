import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronsLeft,
  FileCheck,
  Files,
  Flag,
  LayoutDashboard,
  Monitor,
  PiggyBank,
  Scale,
  Moon,
  Settings,
  Sun,
  TableProperties,
  type LucideIcon,
} from "lucide-react";
import { UserMenu } from "./AuditGate";

/**
 * Moldura do portal no padrão dos dashboards da Logística Nacional (padrao-dash-log-nac):
 * menu lateral Azul recolhível com linha Verde na borda direita e topo com o nome do painel
 * em Verde e a data da última carga dos dados.
 */

export const LOGO_URL =
  "https://cdn.redeancora.com.br/Manual_da_Marca/Logotipo_Oficial/Logotipo_Oficial_Rede_ANCORA.png";
export const PANEL_TITLE = "Auditoria Inteligente de Fretes";
/** Elemento do topo onde a aba ativa pode colocar período e botão Filtros (via portal). */
export const TOPO_TOOLS_ID = "topo-tools";

export type ThemeMode = "system" | "light" | "dark";
export type DashView =
  "overview" | "upload" | "invoices" | "ctes" | "tables" | "bid" | "saving" | "alerts" | "settings";

const tabs: { view: DashView; to: string; name: string; Icon: LucideIcon }[] = [
  { view: "overview", to: "/", name: "Visão Geral", Icon: LayoutDashboard },
  { view: "invoices", to: "/auditoria-faturas", name: "Auditoria de Faturas", Icon: Files },
  { view: "ctes", to: "/auditoria-ctes", name: "Auditoria de CT-es", Icon: FileCheck },
  { view: "tables", to: "/tabelas-frete", name: "Tabelas de Frete", Icon: TableProperties },
  { view: "bid", to: "/bid", name: "BID", Icon: Scale },
  { view: "saving", to: "/saving", name: "Saving", Icon: PiggyBank },
  { view: "alerts", to: "/central-alertas", name: "Central de Alertas", Icon: Flag },
  { view: "settings", to: "/configuracoes", name: "Configurações", Icon: Settings },
];
const themes: { mode: ThemeMode; label: string; Icon: LucideIcon }[] = [
  { mode: "system", label: "Seguir o sistema", Icon: Monitor },
  { mode: "light", label: "Tema claro", Icon: Sun },
  { mode: "dark", label: "Tema escuro", Icon: Moon },
];

const MENU_KEY = "dash-menu";
/** Menu recolhido ou aberto, lembrado entre as visitas. */
export function useMenuCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    setCollapsed(window.localStorage.getItem(MENU_KEY) === "recolhido");
  }, []);
  const toggle = () =>
    setCollapsed((old) => {
      window.localStorage.setItem(MENU_KEY, old ? "aberto" : "recolhido");
      return !old;
    });
  return [collapsed, toggle];
}

/** Data em dd/mm/aaaa no horário de Brasília. */
export const dateBrasilia = (ms: number) =>
  new Date(ms).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export function DashRail({
  view,
  collapsed,
  onToggle,
  themeMode,
  onTheme,
  counts = {},
}: {
  view: DashView;
  collapsed: boolean;
  onToggle: () => void;
  themeMode: ThemeMode;
  onTheme: (mode: ThemeMode) => void;
  counts?: Partial<Record<DashView, number>>;
}) {
  return (
    <aside className="rail" aria-label="Menu">
      <div className="rail-brand">
        <img src={LOGO_URL} alt="Rede ANCORA" />
        <span>Auditoria de Fretes · Logística</span>
      </div>
      <nav className="rail-nav">
        {tabs.map(({ view: v, to, name, Icon }) => {
          const count = counts[v] ?? 0;
          return (
            <Link
              key={v}
              to={to}
              className={`rail-item ${view === v || (v === "invoices" && view === "upload") ? "active" : ""}`}
              title={collapsed ? name : undefined}
              aria-current={view === v ? "page" : undefined}
            >
              <span className="rail-ico">
                <Icon aria-hidden="true" />
                {count > 0 && <i className="rail-dot" aria-hidden="true" />}
              </span>
              <span className="rail-name">{name}</span>
              {count > 0 && (
                <span className="cont" aria-label={`${count} pendências`}>
                  {count.toLocaleString("pt-BR")}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="rail-foot">
        <div className="rail-theme" role="group" aria-label="Tema">
          {themes.map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={themeMode === mode}
              onClick={() => onTheme(mode)}
            >
              <Icon aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="rail-autor">
          Desenvolvido por Gedson Garcia
          <br />
          <a href="mailto:gedson.garcia@redeancora.com.br">gedson.garcia@redeancora.com.br</a>
        </div>
        <p className="rail-note">
          <i aria-hidden="true" />
          CT-es importados por XML · Lovable Cloud
        </p>
        <button
          type="button"
          className="rail-toggle"
          onClick={onToggle}
          aria-expanded={!collapsed}
          title={collapsed ? "Expandir menu" : "Recolher menu"}
        >
          <ChevronsLeft aria-hidden="true" />
          <span>{collapsed ? "Expandir menu" : "Recolher menu"}</span>
        </button>
      </div>
    </aside>
  );
}

export function DashTopo({ updatedAt, loading }: { updatedAt: number; loading: boolean }) {
  // Data só no navegador, para o HTML do servidor e o do cliente baterem.
  const [label, setLabel] = useState("");
  useEffect(() => setLabel(updatedAt ? dateBrasilia(updatedAt) : ""), [updatedAt]);
  return (
    <header className="topo">
      <img className="topo-logo" src={LOGO_URL} alt="Rede ANCORA" />
      <div className="ident">
        <h1>{PANEL_TITLE}</h1>
        <span className="atualizacao">
          <i className="led" aria-hidden="true" />
          {loading ? "Carregando cadastros…" : label ? `Atualização ${label}` : "Atualização"}
        </span>
      </div>
      <div className="topo-tools" id={TOPO_TOOLS_ID} />
      <UserMenu />
    </header>
  );
}

/** Cabeçalho de seção das abas (nome da funcionalidade, resumo e ações). */
export function SectionHead({
  title,
  text,
  actions,
}: {
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {text && <p className="subtitle">{text}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
