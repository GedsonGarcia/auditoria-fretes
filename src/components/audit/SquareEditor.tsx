import { useEffect, useMemo, useState, type ClipboardEvent } from "react";
import {
  ClipboardPaste,
  Plus,
  ChevronDown,
  ChevronUp,
  MapPin,
  Pencil,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuditData } from "./AuditData";
import { errorMessage } from "@/lib/audit-schemas";
import {
  GENERAL_LOCALITY,
  MAX_LOCALITIES,
  normalizeLocality,
  parseLocalities,
} from "@/lib/square-localities";
import { versionNumber } from "@/lib/table-versions";

const UFS =
  "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");
type Notice = { tone: "ok" | "error"; text: string } | null;

type Props = {
  /** Transportadora da tabela aberta: a guia mostra só as praças dela. */
  carrierId?: string;
  /** Praças usadas pela tabela aberta (praça da tabela ou regiões). */
  tableSquareIds?: string[];
};

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item, i) => item === b[i]);

export function SquareEditor({ carrierId = "", tableSquareIds = [] }: Props) {
  const { data, canWrite, saveSquare, updateSquare, deleteSquare } = useAuditData();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [uf, setUf] = useState("");
  const [carrier, setCarrier] = useState("");
  const [geral, setGeral] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  /** Resultado da exclusão, mostrado junto da lista (onde fica o botão Excluir). */
  const [listNotice, setListNotice] = useState<Notice>(null);
  const [pasteBox, setPasteBox] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** Localidades da praça em edição, com as inclusões e exclusões ainda não salvas. */
  const [draft, setDraft] = useState<string[]>([]);
  const [addText, setAddText] = useState("");
  const [draftFilter, setDraftFilter] = useState("");

  // Nova praça cadastrada dentro de uma tabela já vem com a transportadora da tabela.
  useEffect(() => {
    if (!editingId && carrierId) setCarrier(carrierId);
  }, [carrierId, editingId]);

  const carrierName = (id: string | null | undefined) => {
    const found = data.carriers.find((c) => c.id === id);
    return found ? found.display_name || found.legal_name : "—";
  };
  const bySquare = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of data.localities) {
      const list = map.get(item.square_id) ?? [];
      list.push(item.name);
      map.set(item.square_id, list);
    }
    return map;
  }, [data.localities]);
  const inTable = new Set(tableSquareIds.filter(Boolean));
  const onlyCarrier = Boolean(carrierId) && !showAll;
  const ofCarrier = data.squares.filter(
    (s) => !onlyCarrier || s.carrier_id === carrierId || inTable.has(s.id),
  );
  const rows = ofCarrier
    .filter((s) => {
      const term = normalizeLocality(search);
      if (!term) return true;
      const haystack = [s.name, s.state, carrierName(s.carrier_id), ...(bySquare.get(s.id) ?? [])]
        .map(normalizeLocality)
        .join(" | ");
      return haystack.includes(term);
    })
    // Praças desta tabela primeiro.
    .sort((a, b) => Number(inTable.has(b.id)) - Number(inTable.has(a.id)));

  function missingField() {
    if (!name.trim()) return "Informe o nome da praça.";
    if (!uf) return "Selecione a UF.";
    if (!carrier) return "Selecione a transportadora.";
    return "";
  }

  /** Tabelas de frete (versões) que usam a praça, como praça da tabela ou como região. */
  const versionsUsing = (id: string) =>
    data.versions.filter((v) => {
      const regions = (v as { regions?: unknown }).regions;
      return (
        v.square_id === id ||
        (Array.isArray(regions) &&
          regions.some(
            (r) => typeof r === "object" && r !== null && "square_id" in r && r.square_id === id,
          ))
      );
    });
  const dateBr = (iso: string) => iso.split("-").reverse().join("/");
  const versionLabel = (v: (typeof data.versions)[number]) =>
    `${carrierName(v.carrier_id)} · ${
      data.branches.find((b) => b.id === v.branch_id)?.name ?? "filial"
    } · v${versionNumber(data.versions, v.id)} (vigência ${dateBr(v.valid_from)} a ${
      v.valid_until ? dateBr(v.valid_until) : "sem término"
    })`;

  function resetForm() {
    setEditingId(null);
    setName("");
    setGeral(false);
    setPasteBox(false);
    setDraft([]);
    setAddText("");
    setDraftFilter("");
  }

  /** Inclui na lista em edição as localidades digitadas ou coladas (sem repetir). */
  function addLocalities(text: string) {
    const parsed = parseLocalities(text);
    if (!parsed.length) {
      setNotice({
        tone: "error",
        text: "Nenhuma localidade para incluir. Digite ou cole uma localidade por linha.",
      });
      return;
    }
    const known = new Set(draft.map(normalizeLocality));
    const fresh = parsed.filter((item) => !known.has(normalizeLocality(item)));
    if (draft.length + fresh.length > MAX_LOCALITIES) {
      setNotice({ tone: "error", text: "A lista passa do limite de 5.000 localidades." });
      return;
    }
    setDraft([...draft, ...fresh]);
    setAddText("");
    const repeated = parsed.length - fresh.length;
    setNotice({
      tone: "ok",
      text: `${fresh.length} localidade(s) incluída(s)${
        repeated ? `; ${repeated} já estava(m) na praça` : ""
      }. Clique em Salvar edição para gravar.`,
    });
  }

  const duplicateOf = (excludeId: string | null) =>
    data.squares.find(
      (s) =>
        s.id !== excludeId &&
        s.carrier_id === carrier &&
        s.state === uf &&
        normalizeLocality(s.name) === normalizeLocality(name),
    );

  async function saveEdit() {
    const problem = missingField();
    if (problem || !editingId) {
      setNotice({ tone: "error", text: problem || "Nenhuma praça em edição." });
      return;
    }
    if (duplicateOf(editingId)) {
      setNotice({
        tone: "error",
        text: "Já existe outra praça com este nome, UF e transportadora.",
      });
      return;
    }
    const wasGeneral = isGeneral(editingId);
    const saved = wasGeneral ? [] : (bySquare.get(editingId) ?? []);
    if (!geral && !draft.length) {
      setNotice({
        tone: "error",
        text: "A praça precisa de pelo menos uma localidade. Inclua as localidades ou marque Geral.",
      });
      return;
    }
    const localities = geral
      ? wasGeneral
        ? null
        : [GENERAL_LOCALITY]
      : wasGeneral || !sameList(draft, saved)
        ? draft
        : null;
    const savedKeys = new Set(saved.map(normalizeLocality));
    const draftKeys = new Set(draft.map(normalizeLocality));
    const added = draft.filter((l) => !savedKeys.has(normalizeLocality(l))).length;
    const removed = saved.filter((l) => !draftKeys.has(normalizeLocality(l))).length;
    setBusy(true);
    try {
      await updateSquare({
        id: editingId,
        name: name.trim(),
        state: uf,
        carrier_id: carrier,
        ...(localities ? { localities } : {}),
      });
      const changes =
        localities && !geral
          ? ` ${draft.length} localidade(s)${
              added || removed ? ` (${added} incluída(s), ${removed} removida(s))` : ""
            }.`
          : geral && !wasGeneral
            ? " Agora abrange todas as localidades da UF."
            : "";
      setNotice({ tone: "ok", text: `Edição da praça "${name.trim()}" salva.${changes}` });
      resetForm();
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    const square = data.squares.find((s) => s.id === id);
    if (!square) return;
    const used = versionsUsing(id);
    if (used.length) {
      setListNotice({
        tone: "error",
        text: [
          `A praça "${square.name}" não pode ser excluída: é usada em ${used.length} versão(ões) de tabela de frete (como praça ou região):`,
          ...used.slice(0, 8).map((v) => `• ${versionLabel(v)}`),
          ...(used.length > 8 ? [`… e mais ${used.length - 8}.`] : []),
          "Exclua as versões antigas em Vigência e Histórico e tire a praça da versão atual (guia Tabela Comercial); depois exclua a praça.",
        ].join("\n"),
      });
      return;
    }
    const count = bySquare.get(id)?.length ?? 0;
    if (
      !window.confirm(
        `Excluir a praça "${square.name}" (${square.state} · ${carrierName(square.carrier_id)})${
          isGeneral(id) ? "" : ` e suas ${count} localidade(s)`
        }? Esta ação não pode ser desfeita.`,
      )
    )
      return;
    setBusy(true);
    try {
      await deleteSquare(id);
      if (editingId === id) resetForm();
      if (expanded === id) setExpanded(null);
      setListNotice({ tone: "ok", text: `Praça "${square.name}" excluída.` });
    } catch (error) {
      setListNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  const isGeneral = (id: string) => {
    const list = bySquare.get(id);
    return list?.length === 1 && list[0] === GENERAL_LOCALITY;
  };

  async function importText(text: string) {
    await saveList(parseLocalities(text));
  }

  function onAddPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    // Colar várias linhas (do Excel) já inclui na lista; uma palavra só segue para o campo.
    const text = event.clipboardData.getData("text");
    if (!/\n/.test(text.trim())) return;
    event.preventDefault();
    addLocalities(text);
  }

  async function saveList(localities: string[]) {
    const general = localities.length === 1 && localities[0] === GENERAL_LOCALITY;
    if (!localities.length) {
      setNotice({
        tone: "error",
        text: "Nenhuma localidade encontrada. Copie a coluna de localidades na planilha e tente de novo.",
      });
      return;
    }
    if (localities.length > MAX_LOCALITIES) {
      setNotice({ tone: "error", text: "A lista passa do limite de 5.000 localidades." });
      return;
    }
    if (editingId) {
      if (duplicateOf(editingId)) {
        setNotice({
          tone: "error",
          text: "Já existe outra praça com este nome, UF e transportadora.",
        });
        return;
      }
      setBusy(true);
      try {
        await updateSquare({
          id: editingId,
          name: name.trim(),
          state: uf,
          carrier_id: carrier,
          localities,
        });
        setNotice({
          tone: "ok",
          text: general
            ? `Praça "${name.trim()}" agora abrange todas as localidades de ${uf}.`
            : `Localidades da praça "${name.trim()}" substituídas: ${localities.length} localidade(s).`,
        });
        resetForm();
      } catch (error) {
        setNotice({ tone: "error", text: errorMessage(error) });
      } finally {
        setBusy(false);
      }
      return;
    }
    const existing = duplicateOf(null);
    if (
      existing &&
      !window.confirm(
        `A praça "${existing.name}" (${uf} · ${carrierName(carrier)}) já existe com ${
          isGeneral(existing.id)
            ? "todas as localidades da UF (Geral)"
            : `${bySquare.get(existing.id)?.length ?? 0} localidade(s)`
        }. Substituir por ${
          general ? "todas as localidades da UF (Geral)" : `uma nova lista com ${localities.length}`
        }?`,
      )
    )
      return;
    setBusy(true);
    try {
      await saveSquare({ name: name.trim(), state: uf, carrier_id: carrier, localities });
      setNotice({
        tone: "ok",
        text: general
          ? `Praça geral "${name.trim()}" salva: vale para todas as localidades de ${uf} (${carrierName(carrier)}).`
          : `${localities.length} localidade(s) importada(s) para a praça "${name.trim()}" (${uf} · ${carrierName(carrier)}).`,
      });
      setPasteBox(false);
      setName("");
      setGeral(false);
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function importFromClipboard() {
    const problem = missingField();
    if (problem) {
      setNotice({ tone: "error", text: problem });
      return;
    }
    setNotice(null);
    if (geral && !editingId) {
      await saveList([GENERAL_LOCALITY]);
      return;
    }
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setPasteBox(true);
      return;
    }
    await importText(text);
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    void importText(event.clipboardData.getData("text"));
  }

  function edit(id: string) {
    const square = data.squares.find((s) => s.id === id);
    if (!square) return;
    setName(square.name);
    setUf(square.state);
    setCarrier(square.carrier_id ?? "");
    setGeral(isGeneral(id));
    setEditingId(id);
    setPasteBox(false);
    setDraft(isGeneral(id) ? [] : [...(bySquare.get(id) ?? [])]);
    setAddText("");
    setDraftFilter("");
    setNotice({
      tone: "ok",
      text: `Editando "${square.name}". Altere os dados, inclua ou remova localidades e clique em Salvar edição.`,
    });
  }

  return (
    <div className="square-editor">
      <div className="panel table-panel">
        <div className="panel-head">
          <div className="panel-head-main">
            <span className="panel-icon" aria-hidden="true">
              <MapPin />
            </span>
            <div>
              <div className="panel-title">{editingId ? "Editar praça" : "Nova praça"}</div>
              <div className="panel-sub">
                Dê um nome, escolha a UF e a transportadora. Depois copie a coluna de localidades na
                planilha do Excel e clique em Importar praça. Para a UF inteira, marque Geral.
              </div>
            </div>
          </div>
        </div>
        <div className="panel-body square-form-new">
          <div className="field">
            <label htmlFor="square-new-name">Nome da praça *</label>
            <input
              id="square-new-name"
              placeholder="Ex.: Grande Vitória"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="square-new-uf">UF *</label>
            <select id="square-new-uf" value={uf} onChange={(e) => setUf(e.target.value)}>
              <option value="">Selecione</option>
              {UFS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="square-new-carrier">Transportadora *</label>
            <select
              id="square-new-carrier"
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
            >
              <option value="">Selecione</option>
              {data.carriers
                .filter((c) => c.active || c.id === carrier)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_name || c.legal_name}
                  </option>
                ))}
            </select>
          </div>
          <label className="square-general">
            <input
              type="checkbox"
              checked={geral}
              onChange={(e) => {
                setGeral(e.target.checked);
                if (e.target.checked && !name.trim()) setName("Geral");
                setPasteBox(false);
              }}
            />
            <span>
              <b>Geral</b>
              <small>Abrange todas as localidades da UF</small>
            </span>
          </label>
          {editingId ? (
            <div className="square-edit-actions">
              <Button
                variant="approved"
                size="approved"
                type="button"
                className="btn-primary"
                disabled={busy || !canWrite}
                onClick={() => void saveEdit()}
              >
                <Save />
                {busy ? "Salvando…" : "Salvar edição"}
              </Button>
              <Button
                variant="approved"
                size="approved"
                type="button"
                disabled={busy}
                onClick={() => {
                  resetForm();
                  setNotice(null);
                }}
              >
                <X />
                Cancelar edição
              </Button>
            </div>
          ) : (
            <Button
              variant="approved"
              size="approved"
              type="button"
              className="btn-primary square-import"
              disabled={busy || !canWrite}
              title={canWrite ? undefined : "Seu perfil não pode cadastrar praças"}
              onClick={() => void importFromClipboard()}
            >
              <ClipboardPaste />
              {busy ? "Salvando…" : geral ? "Salvar praça geral" : "Importar praça"}
            </Button>
          )}
        </div>
        {editingId && !geral && (
          <div className="square-localities-edit">
            <div className="square-localities-head">
              <b>Localidades da praça ({draft.length})</b>
              {draft.length > 0 && (
                <button
                  type="button"
                  className="link-button"
                  disabled={busy || !canWrite}
                  onClick={() => {
                    if (window.confirm("Remover todas as localidades da lista em edição?"))
                      setDraft([]);
                  }}
                >
                  Remover todas
                </button>
              )}
            </div>
            <div className="square-add">
              <textarea
                aria-label="Localidades para incluir"
                placeholder="Digite ou cole as localidades para incluir, uma por linha (ex.: Serra)"
                value={addText}
                disabled={busy || !canWrite}
                onChange={(e) => setAddText(e.target.value)}
                onPaste={onAddPaste}
              />
              <Button
                variant="approved"
                size="approved"
                type="button"
                disabled={busy || !canWrite || !addText.trim()}
                onClick={() => addLocalities(addText)}
              >
                <Plus />
                Incluir na lista
              </Button>
            </div>
            {draft.length > 30 && (
              <label className="search-field square-search">
                <Search />
                <input
                  aria-label="Filtrar localidades da praça"
                  placeholder="Filtrar localidades"
                  value={draftFilter}
                  onChange={(e) => setDraftFilter(e.target.value)}
                />
              </label>
            )}
            <div className="square-chips editable">
              {draft
                .filter(
                  (item) =>
                    !draftFilter.trim() ||
                    normalizeLocality(item).includes(normalizeLocality(draftFilter)),
                )
                .map((item) => {
                  const isNew = !(bySquare.get(editingId) ?? []).some(
                    (old) => normalizeLocality(old) === normalizeLocality(item),
                  );
                  return (
                    <span key={item} className={isNew ? "new" : undefined}>
                      {item}
                      <button
                        type="button"
                        aria-label={`Remover ${item}`}
                        disabled={busy || !canWrite}
                        onClick={() => setDraft(draft.filter((d) => d !== item))}
                      >
                        <X />
                      </button>
                    </span>
                  );
                })}
              {!draft.length && <em>Nenhuma localidade. Inclua acima ou marque Geral.</em>}
            </div>
          </div>
        )}
        {pasteBox && (
          <div className="square-paste">
            <p>
              O navegador não liberou a leitura automática da área de transferência. Clique na caixa
              abaixo e pressione <b>Ctrl+V</b>.
            </p>
            <textarea
              autoFocus
              aria-label="Colar lista de localidades"
              placeholder="Pressione Ctrl+V aqui"
              onPaste={onPaste}
              readOnly={busy}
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
      </div>

      <div className="panel table-panel">
        <div className="panel-head">
          <div className="panel-head-main">
            <span className="panel-icon" aria-hidden="true">
              <MapPin />
            </span>
            <div>
              <div className="panel-title">Praças cadastradas</div>
              <div className="panel-sub">
                {onlyCarrier
                  ? `Praças de ${carrierName(carrierId)}, a transportadora desta tabela. As praças usadas na tabela aparecem primeiro.`
                  : "Cada praça reúne as localidades de uma UF atendidas por uma transportadora."}
              </div>
            </div>
          </div>
          <span className="badge-count">{ofCarrier.length} praça(s)</span>
        </div>
        <div className="panel-body">
          <label className="search-field square-search">
            <Search />
            <input
              aria-label="Pesquisar praças"
              placeholder="Pesquisar praça, UF, transportadora ou localidade"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {listNotice && (
            <p
              className={`square-notice ${listNotice.tone} square-list-notice`}
              role={listNotice.tone === "error" ? "alert" : "status"}
            >
              {listNotice.text}
            </p>
          )}
          {carrierId && (
            <label className="square-show-all">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Mostrar praças de outras transportadoras
            </label>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Praça</th>
                  <th>UF</th>
                  <th>Transportadora</th>
                  <th>Localidades</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.length ? (
                  rows.map((s) => {
                    const list = bySquare.get(s.id) ?? [];
                    const open = expanded === s.id;
                    return [
                      <tr key={s.id} className={editingId === s.id ? "square-editing" : undefined}>
                        <td>
                          <b>{s.name}</b>
                          {inTable.has(s.id) && (
                            <span className="calc-chip green square-in-table">Nesta tabela</span>
                          )}
                        </td>
                        <td>{s.state}</td>
                        <td>{carrierName(s.carrier_id)}</td>
                        <td>
                          {isGeneral(s.id) ? (
                            <span className="calc-chip blue">Geral · todas da UF</span>
                          ) : (
                            list.length
                          )}
                        </td>
                        <td className="square-actions">
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            disabled={!list.length || isGeneral(s.id)}
                            onClick={() => setExpanded(open ? null : s.id)}
                          >
                            {open ? <ChevronUp /> : <ChevronDown />}
                            {open ? "Ocultar" : "Ver localidades"}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            disabled={!canWrite}
                            onClick={() => edit(s.id)}
                          >
                            <Pencil />
                            Editar
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            className="square-delete"
                            disabled={!canWrite || busy}
                            aria-label={`Excluir praça ${s.name}`}
                            onClick={() => void remove(s.id)}
                          >
                            <Trash2 />
                            Excluir
                          </Button>
                        </td>
                      </tr>,
                      open && (
                        <tr key={`${s.id}-list`} className="square-list-row">
                          <td colSpan={5}>
                            <div className="square-chips">
                              {list.map((item) => (
                                <span key={item}>{item}</span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ),
                    ];
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="empty">
                      {search
                        ? "Nenhuma praça encontrada para a pesquisa."
                        : onlyCarrier
                          ? "Nenhuma praça desta transportadora. Cadastre acima."
                          : "Nenhuma praça cadastrada."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
