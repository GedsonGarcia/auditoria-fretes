import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/audit-schemas";
import {
  EMAIL_IMPORT_SOURCE,
  EMAIL_IMPORT_STATUS_LABELS,
  filesSummary,
  type EmailImportLogRow,
} from "@/lib/email-import";
import { listEmailImports, type EmailImportList } from "@/lib/email-import.functions";

type Filter = "todos" | EmailImportLogRow["status"];

const FILTERS: { value: Filter; label: string }[] = [
  { value: "todos", label: "Todos" },
  { value: "ok", label: EMAIL_IMPORT_STATUS_LABELS.ok },
  { value: "parcial", label: EMAIL_IMPORT_STATUS_LABELS.parcial },
  { value: "erro", label: EMAIL_IMPORT_STATUS_LABELS.erro },
  { value: "processando", label: EMAIL_IMPORT_STATUS_LABELS.processando },
];
const TONES: Record<EmailImportLogRow["status"], string> = {
  ok: "green",
  parcial: "amber",
  erro: "red",
  processando: "gray",
};
const SITUATION_TONES: Record<string, string> = {
  completa: "green",
  "com CT-e pendente": "amber",
  "aguardando importação de CT-es": "amber",
  erro: "red",
};

const dateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";

/**
 * Tela "Importações automáticas": o que a rotina diária da pasta "Faturas" do Outlook enviou
 * ao portal, e-mail por e-mail, com o resultado e as mensagens. Só leitura.
 */
export function EmailImportLog() {
  const fetchList = useServerFn(listEmailImports);
  const [filter, setFilter] = useState<Filter>("todos");
  const [list, setList] = useState<EmailImportList | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(
    async (status: Filter) => {
      setLoading(true);
      setError("");
      try {
        setList(await fetchList({ data: { status } }));
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [fetchList],
  );
  useEffect(() => {
    void load(filter);
  }, [load, filter]);

  const rows = list?.rows ?? [];
  return (
    <div className="settings-section email-imports">
      <div className="settings-toolbar">
        <h2>Importações automáticas</h2>
        <div className="settings-commands">
          <label className="email-imports-filter">
            Resultado
            <select
              aria-label="Filtrar por resultado"
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              {FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="approved"
            size="approved"
            disabled={loading}
            onClick={() => void load(filter)}
          >
            <RefreshCw aria-hidden="true" />
            Atualizar
          </Button>
        </div>
      </div>
      <p className="connection-instructions">
        Todo dia, a rotina automática lê a pasta <b>Faturas</b> do e-mail e envia ao portal os XMLs
        de CT-e, as planilhas e as faturas em PDF de cada mensagem. Aqui aparece o que aconteceu com
        cada e-mail. Os registros entram como “{EMAIL_IMPORT_SOURCE}”. <b>Importado</b>: tudo
        entrou. <b>Importado em parte</b>: algo entrou e algo precisa de atenção. <b>Com erro</b>:
        nada entrou; o e-mail vai para Faturas/Com erro.
      </p>
      {error && (
        <p role="alert" className="settings-message">
          {error}
        </p>
      )}
      {list && !list.available ? (
        <p className="empty">
          O banco ainda não tem o registro das importações automáticas. Peça ao Lovable o item 6 de
          docs/pedido-banco-lovable.md.
        </p>
      ) : (
        <div className="settings-registers table-wrap">
          <table>
            <thead>
              <tr>
                <th>Recebido em</th>
                <th>E-mail</th>
                <th>Arquivos</th>
                <th>Resultado</th>
                <th>Mensagens</th>
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((row) => {
                  const messages = row.result?.mensagens ?? row.messages ?? [];
                  const invoices = row.result?.faturas ?? [];
                  const ctes = row.result?.ctes;
                  const expanded = open === row.id;
                  return (
                    <tr key={row.id}>
                      <td>
                        {dateTime(row.received_at ?? row.created_at)}
                        <small className="email-imports-sub">
                          Importado em {dateTime(row.finished_at ?? row.created_at)}
                        </small>
                      </td>
                      <td>
                        <b>{row.subject || "(sem assunto)"}</b>
                        <small className="email-imports-sub">
                          {row.sender || "remetente não informado"}
                        </small>
                      </td>
                      <td title={row.files.map((f) => `${f.tipo}: ${f.nome}`).join("\n")}>
                        {filesSummary(row.files)}
                      </td>
                      <td>
                        <span className={`tag ${TONES[row.status]}`}>
                          {EMAIL_IMPORT_STATUS_LABELS[row.status]}
                        </span>
                        {ctes && (
                          <small className="email-imports-sub">
                            CT-es: {ctes.inseridos} novos, {ctes.atualizados} atualizados,{" "}
                            {ctes.ignorados} ignorados
                          </small>
                        )}
                      </td>
                      <td>
                        {invoices.length === 0 && messages.length === 0 ? (
                          "—"
                        ) : (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-expanded={expanded}
                              onClick={() => setOpen(expanded ? null : row.id)}
                            >
                              {expanded ? "Ocultar detalhes" : "Ver detalhes"}
                            </Button>
                            {expanded && (
                              <div className="email-imports-details">
                                {invoices.length > 0 && (
                                  <ul>
                                    {invoices.map((f, i) => (
                                      <li key={`${f.numero}-${i}`}>
                                        Fatura <b>{f.numero}</b> · {f.transportadora}{" "}
                                        <span
                                          className={`tag ${SITUATION_TONES[f.situacao] ?? "gray"}`}
                                        >
                                          {f.situacao}
                                        </span>
                                        <br />
                                        {f.mensagem}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {messages.length > 0 && (
                                  <ul>
                                    {messages.map((m, i) => (
                                      <li key={i}>{m}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="empty">
                    {loading
                      ? "Carregando importações…"
                      : filter === "todos"
                        ? "Nenhum e-mail importado pela rotina automática ainda."
                        : "Nenhum e-mail com este resultado."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {list?.truncated && <p className="filter-meta">Mostrando os 200 e-mails mais recentes.</p>}
    </div>
  );
}
