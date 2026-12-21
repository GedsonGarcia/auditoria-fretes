import { useState, type ClipboardEvent } from "react";
import { ClipboardPaste, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  parseTdaPaste,
  parseTdePaste,
  parseTrtPaste,
  validateTda,
  validateTde,
  validateTrt,
  type TdaRow,
  type TdeRow,
} from "@/lib/fee-lists";
import { parseLeadTimePaste, validateLeadTimes } from "@/lib/lead-times";

type Notice = { tone: "ok" | "error"; text: string } | null;

type Props =
  | {
      kind: "tda" | "trt" | "prazo";
      rows: TdaRow[];
      onChange: (rows: TdaRow[]) => void;
      canWrite: boolean;
    }
  | { kind: "tde"; rows: TdeRow[]; onChange: (rows: TdeRow[]) => void; canWrite: boolean };

const COPY = {
  tda: {
    title: "TDA por localidade / CEP",
    sub: "Onde esta transportadora cobra TDA, por localidade, CEP ou faixa de CEP. Com valor, a auditoria cobra esse valor; com o valor em branco, usa a TDA da Tabela Comercial (valor fixo, percentual e mínimo). Quando há lista, ela substitui a TDA genérica (nunca somam).",
    button: "Importar lista TDA",
    help: "Copie do Excel 2 colunas (LOCALIDADE | VALOR) ou 3 colunas (CEP INICIAL | CEP FINAL | VALOR), com ou sem cabeçalho. A localidade pode trazer a UF (ex.: Cariacica/ES). O valor pode ficar em branco. Se alguma linha estiver errada, nada é importado.",
    empty: "Nenhuma localidade na lista. Sem lista, vale a regra de TDA da Tabela Comercial.",
  },
  trt: {
    title: "TRT por localidade / CEP",
    sub: "Onde esta transportadora cobra TRT (restrição de trânsito), por localidade ou faixa de CEP do destino. Com valor, a auditoria cobra esse valor; com o valor em branco, usa o TRT percentual e o TRT mínimo da Tabela Comercial. Destino fora da lista não paga TRT.",
    button: "Importar lista TRT",
    help: "Copie do Excel: LOCALIDADE | VALOR, CEP INICIAL | CEP FINAL | VALOR ou LOCALIDADE | CEP INICIAL | CEP FINAL | VALOR, com ou sem cabeçalho. O valor pode ficar em branco. Linha com localidade vale pela localidade; sem localidade, pela faixa de CEP. Se alguma linha estiver errada, nada é importado.",
    empty:
      "Nenhuma localidade na lista. Sem lista, a TRT segue a Regra de Cálculo (condicional: não cobrada na auditoria).",
  },
  prazo: {
    title: "Prazos de entrega",
    sub: "Prazo de entrega desta transportadora em dias úteis, por cidade, cidade/UF, UF inteira, CEP ou faixa de CEP do destino. Não entra no cálculo do frete: serve para comparar prazos no BID e na troca de transportadora. A cidade vale antes da faixa de CEP, e a faixa de CEP antes da UF.",
    button: "Importar prazos",
    help: "Copie do Excel: LOCALIDADE | PRAZO, CEP INICIAL | CEP FINAL | PRAZO ou LOCALIDADE | CEP INICIAL | CEP FINAL | PRAZO, com ou sem cabeçalho. A localidade pode ser a cidade (Serra/ES) ou só a UF (ES). Prazo em dias úteis (3, 3 dias ou D+3). Se alguma linha estiver errada, nada é importado.",
    empty:
      "Nenhum prazo cadastrado. Sem prazos, o BID e a troca mostram o prazo como não informado.",
  },
  tde: {
    title: "TDE por destinatário",
    sub: "Destinatários em que esta transportadora cobra TDE (pelo CNPJ ou CPF). Com valor, a auditoria cobra esse valor; com o valor em branco, usa a TDE da Tabela Comercial (valor fixo, percentual e mínimo). Quando há lista, ela substitui a TDE genérica (nunca somam).",
    button: "Importar lista TDE",
    help: "Copie do Excel 3 colunas: NOME DO DESTINATÁRIO | CNPJ ou CPF | VALOR, com ou sem cabeçalho. O valor pode ficar em branco. Se alguma linha estiver errada, nada é importado.",
    empty: "Nenhum destinatário na lista. Sem lista, vale a regra de TDE da Tabela Comercial.",
  },
} as const;

/** Guias 5 (TDA), 6 (TDE), 7 (TRT) e 8 (prazos de entrega) da tabela de frete: lista editável e importação colada do Excel. */
export function FeeListsEditor(props: Props) {
  const { kind, canWrite } = props;
  const copy = COPY[kind];
  const [notice, setNotice] = useState<Notice>(null);
  const [pasteBox, setPasteBox] = useState(false);
  const errors =
    props.kind === "tde"
      ? validateTde(props.rows).errors
      : props.kind === "trt"
        ? validateTrt(props.rows).errors
        : props.kind === "prazo"
          ? validateLeadTimes(props.rows).errors
          : validateTda(props.rows).errors;
  const byPlace = props.kind !== "tde";

  const importText = (text: string) => {
    const parsed =
      kind === "tda"
        ? parseTdaPaste(text)
        : kind === "trt"
          ? parseTrtPaste(text)
          : kind === "prazo"
            ? parseLeadTimePaste(text)
            : parseTdePaste(text);
    if (parsed.error) {
      setNotice({ tone: "error", text: `Nada foi importado. ${parsed.error}` });
      return;
    }
    if (
      props.rows.length &&
      !window.confirm(
        `Substituir as ${props.rows.length} linha(s) atuais pelas ${parsed.rows.length} coladas?`,
      )
    )
      return;
    if (props.kind !== "tde") props.onChange(parsed.rows as TdaRow[]);
    else props.onChange(parsed.rows as TdeRow[]);
    setPasteBox(false);
    setNotice({
      tone: "ok",
      text: `${parsed.rows.length} linha(s) importada(s). Para gravar, use Salvar tabela / nova versão.`,
    });
  };
  const importFromClipboard = async () => {
    setNotice(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) return importText(text);
    } catch {
      /* navegador sem permissão: usa a caixa de colar */
    }
    setPasteBox(true);
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    importText(event.clipboardData.getData("text"));
  };

  const addRow = () => {
    if (props.kind !== "tde")
      props.onChange([...props.rows, { locality: "", cepFrom: "", cepTo: "", value: "" }]);
    else props.onChange([...props.rows, { name: "", cnpj: "", value: "" }]);
  };
  const removeRow = (index: number) => {
    if (props.kind !== "tde") props.onChange(props.rows.filter((_, i) => i !== index));
    else props.onChange(props.rows.filter((_, i) => i !== index));
  };
  const cell = (index: number, field: string, value: string) => {
    if (props.kind !== "tde")
      props.onChange(props.rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
    else props.onChange(props.rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  };
  const input = (index: number, field: string, value: string, label: string, placeholder = "") => (
    <input
      aria-label={`${label} da linha ${index + 1}`}
      value={value}
      placeholder={placeholder}
      disabled={!canWrite}
      onChange={(e) => cell(index, field, e.target.value)}
    />
  );

  return (
    <div className="panel table-panel fee-list-editor">
      <div className="panel-head">
        <div className="panel-head-main">
          <div>
            <div className="panel-title">{copy.title}</div>
            <div className="panel-sub">{copy.sub}</div>
          </div>
        </div>
        <span className="badge-count">{props.rows.length} linha(s)</span>
      </div>
      <div className="panel-body">
        <div className="square-edit-actions">
          <Button
            variant="approved"
            size="approved"
            type="button"
            className="btn-primary"
            disabled={!canWrite}
            onClick={() => void importFromClipboard()}
          >
            <ClipboardPaste />
            {copy.button}
          </Button>
          <Button
            variant="approved"
            size="approved"
            type="button"
            disabled={!canWrite}
            onClick={addRow}
          >
            <Plus />
            Adicionar linha
          </Button>
        </div>
        <p className="panel-sub">{copy.help}</p>
        {pasteBox && (
          <div className="square-paste">
            <p>
              O navegador não liberou a leitura automática da área de transferência. Clique na caixa
              abaixo e pressione <b>Ctrl+V</b>.
            </p>
            <textarea
              autoFocus
              aria-label={`Colar ${copy.button.toLowerCase().replace("importar ", "")}`}
              placeholder="Pressione Ctrl+V aqui"
              onPaste={onPaste}
            />
            <Button
              variant="approved"
              size="approved"
              type="button"
              onClick={() => setPasteBox(false)}
            >
              Cancelar
            </Button>
          </div>
        )}
        {notice && (
          <p
            className={`square-notice ${notice.tone}`}
            role={notice.tone === "error" ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
        {errors.length > 0 && (
          <p className="square-notice error" role="alert">
            Corrija antes de salvar a tabela: {errors.slice(0, 5).join(" ")}
            {errors.length > 5 ? ` (+${errors.length - 5})` : ""}
          </p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              {byPlace ? (
                <tr>
                  <th>Localidade</th>
                  <th>CEP inicial</th>
                  <th>CEP final</th>
                  <th>{kind === "prazo" ? "Prazo (dias úteis)" : "Valor"}</th>
                  <th />
                </tr>
              ) : (
                <tr>
                  <th>Nome do destinatário</th>
                  <th>CNPJ / CPF</th>
                  <th>Valor</th>
                  <th />
                </tr>
              )}
            </thead>
            <tbody>
              {props.rows.length === 0 ? (
                <tr>
                  <td colSpan={byPlace ? 5 : 4} className="empty">
                    {copy.empty}
                  </td>
                </tr>
              ) : props.kind !== "tde" ? (
                props.rows.map((r, i) => (
                  <tr key={i}>
                    <td>
                      {input(
                        i,
                        "locality",
                        r.locality,
                        "Localidade",
                        kind === "prazo" ? "Cidade/UF ou só a UF" : "Cidade ou Cidade/UF",
                      )}
                    </td>
                    <td>{input(i, "cepFrom", r.cepFrom, "CEP inicial", "00000-000")}</td>
                    <td>{input(i, "cepTo", r.cepTo, "CEP final", "00000-000")}</td>
                    <td>
                      {kind === "prazo"
                        ? input(i, "value", r.value, "Prazo", "ex.: 3")
                        : input(i, "value", r.value, "Valor", "Em branco: Tabela Comercial")}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="square-delete"
                        aria-label={`Excluir linha ${i + 1}`}
                        disabled={!canWrite}
                        onClick={() => removeRow(i)}
                      >
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                props.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{input(i, "name", r.name, "Nome")}</td>
                    <td>{input(i, "cnpj", r.cnpj, "CNPJ ou CPF", "00.000.000/0000-00")}</td>
                    <td>{input(i, "value", r.value, "Valor", "Em branco: Tabela Comercial")}</td>
                    <td>
                      <button
                        type="button"
                        className="square-delete"
                        aria-label={`Excluir linha ${i + 1}`}
                        disabled={!canWrite}
                        onClick={() => removeRow(i)}
                      >
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
