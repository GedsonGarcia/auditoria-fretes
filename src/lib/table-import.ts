import {
  COMMERCIAL_FIELDS,
  CUBAGE_FIELD,
  MIN_FREIGHT_FIELD,
  TAC_FIXED_FIELD,
  TAC_PERCENT_FIELD,
  fieldUnit,
  type WeightBand,
} from "./freight-rules";

/**
 * Leitura de tabelas de frete de transportadoras (Excel ou PDF) sem IA: um dicionário de
 * taxas com sinônimos usados no mercado, conversão de unidades e detecção de três layouts:
 *  - lista de taxas ("GRIS | 0,15% | mín. R$ 4,50");
 *  - matriz com uma linha por praça e colunas de faixas de peso e taxas;
 *  - matriz transposta, com uma coluna por praça e linhas de faixas de peso e taxas.
 * O resultado só preenche o formulário; o usuário confere e salva.
 */

/** Célula com a posição horizontal (coluna no Excel; coordenada x no PDF). */
export type Cell = { text: string; x0: number; x1: number };
export type TableSource = { name: string; rows: Cell[][] };

export type ImportedValue = { value: string; source: string; note?: string };
export type ImportedRegion = {
  label: string;
  state: string;
  values: Record<string, ImportedValue>;
  bands: WeightBand[];
  source: string;
};
export type UnknownLine = { text: string; source: string };
export type TableImport = {
  defaults: Record<string, ImportedValue>;
  bands: WeightBand[];
  regions: ImportedRegion[];
  unknown: UnknownLine[];
  warnings: string[];
};

// ---------------------------------------------------------------- texto e números

export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/r\$/g, " rs ")
    .replace(/%/g, " % ")
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const NUMBER = String.raw`-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:[.,]\d+)?`;

/** "1.234,56" → 1234.56; "0,30" → 0.3; "12.5" → 12.5; "1.234" → 1234. */
export function parseNumber(raw: string): number | null {
  const s = raw.replace(/\s/g, "");
  let n: number;
  if (s.includes(",")) n = Number(s.replace(/\./g, "").replace(",", "."));
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) n = Number(s.replace(/\./g, ""));
  else n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export type CellNumber = { value: number; percent: boolean; money: boolean; unit: string };

/** Célula que é um valor: número com R$, % e uma unidade curta opcional ("35,00 por CT-e"). */
export function cellNumber(text: string): CellNumber | null {
  const m = new RegExp(String.raw`^\s*(R\$)?\s*(${NUMBER})\s*(%)?\s*(.*)$`, "i").exec(text);
  if (!m) return null;
  const unit = (m[4] ?? "").trim();
  if (
    /\d/.test(unit) &&
    !/^(\/|por|p\/|a cada|cada)?\s*(fra[çc][ãa]o\s*(de\s*)?)?100\s*kg\.?$/i.test(unit) &&
    !/^kg\s*\/\s*m[³3]$/i.test(unit)
  )
    return null;
  if (unit.length > 30) return null;
  const value = parseNumber(m[2] ?? "");
  if (value === null) return null;
  return { value, percent: Boolean(m[3]) || unit.startsWith("%"), money: Boolean(m[1]), unit };
}

/** Valores que dizem que a taxa não é cobrada. */
const NOT_CHARGED =
  /^(-+|—|–|isento|isenta|nao cobra|nao se aplica|n a|na|nao aplicavel|zero|gratis|incluso|incluido)$/;

// ---------------------------------------------------------------- dicionário de taxas

type Ctx = { min: boolean; percent: boolean; money: boolean };
type Family = { key: string; test: RegExp; pick: (c: Ctx) => string };

const MIN = /\bmin\b|\bminimo\b|\bminima\b|\bminimum\b/;

/**
 * Ordem importa: as taxas específicas vêm antes do frete (ex.: "GRIS % sobre NF" é GRIS,
 * não frete valor; "frete mínimo" é mínimo, não frete peso).
 */
const FAMILIES: Family[] = [
  {
    key: "gris",
    test: /\bgris\b|gerenciamento (de )?risco|\bger risco\b/,
    pick: (c) => (c.min ? "GRIS MÍNIMO" : "GRIS (% SOBRE $ NF)"),
  },
  {
    key: "adv",
    test: /ad valorem|advalorem|\badv\b|\bseguro\b|\brctr ?c\b|\bad val\b/,
    pick: (c) => (c.min ? "ADV MÍNIMO" : "AD VALOREM (% SOBRE $ NF)"),
  },
  {
    key: "trt",
    test: /\btrt\b|restricao (de )?(transito|circulacao)/,
    pick: (c) => (c.min ? "TRT MÍNIMO" : "TRT"),
  },
  {
    key: "emex",
    test: /\bemex\b|emergencia excepcional/,
    pick: (c) => (c.min ? "EMEX MÍNIMO" : c.percent ? "EMEX (%)" : "EMEX (R$/100KG)"),
  },
  {
    key: "trf",
    test: /\btrf\b|regiao fluvial|\bfluvial\b/,
    pick: (c) => (c.money && !c.percent ? "TRF (R$)" : "TRF (%)"),
  },
  {
    key: "tac",
    test: /\btac\b|adicional (de )?frete|adicional emergencial|combustivel|\bbunker\b/,
    pick: (c) => (c.money && !c.percent ? TAC_FIXED_FIELD : TAC_PERCENT_FIELD),
  },
  {
    key: "tde",
    test: /\btde\b|dificuldade (de )?entrega/,
    pick: (c) => (c.min ? "TDE MÍNIMO" : c.percent ? "TDE (%)" : "TDE"),
  },
  {
    key: "tda",
    test: /\btda\b|dificil acesso/,
    pick: (c) => (c.min ? "TDA MÍNIMO" : c.percent ? "TDA (%)" : "TDA"),
  },
  {
    key: "seccat",
    test: /\bsec\b|\bcat\b|\bseccat\b|emissao (de |do )?(cte|ct e|conhecimento)|taxa (de |do )?(cte|ct e|conhecimento)/,
    pick: () => "SEC/CAT",
  },
  { key: "tas", test: /\btas\b/, pick: () => "TAS" },
  { key: "pedagio", test: /pedagio|\bped\b/, pick: () => "PEDÁGIO" },
  {
    key: "cubagem",
    test: /cubag|cubad|cubic|fator (de )?cub|\bm3\b|\bkg m\b/,
    pick: () => CUBAGE_FIELD,
  },
  {
    key: "despacho",
    test: /despacho|\bcoleta\b|\bdesp\b/,
    pick: () => "DESPACHO (OU COLETA)",
  },
  {
    key: "minimo",
    test: /^(frete |valor |taxa |cte |ct e )?(min|minimo|minima)\b|frete (min|minimo)|(valor|taxa|cobranca) (min|minimo|minima)|(min|minimo) (por |p )?(cte|ct e|conhecimento|despacho|frete)/,
    pick: () => MIN_FREIGHT_FIELD,
  },
  {
    key: "frete_valor",
    test: /frete valor|valor frete|frete percentual|frete %|frete ad valorem|\bfv\b|frete nf|percentual (sobre |s )?(a |o )?(valor )?(da |de |do )?(nf|nota|mercadoria)|% (sobre |s )?(o |a )?(valor )?(da |de |do )?(nf|nota|mercadoria)|sobre (o )?valor (da |de |do )?(nf|nota|mercadoria)|% (do |da )?valor (da |de |do )?(nf|nota|mercadoria)/,
    pick: () => "FRETE VALOR (% SOBRE $ NF)",
  },
  {
    key: "frete_peso",
    test: /frete peso|gatilho|excedente|exced|kg adicional|adicional (por |p )?kg|por kg|rs kg|\bfp\b|frete kg|valor (por |p )?kg/,
    pick: () => "FRETE PESO (GATILHO)",
  },
];

/** Palavras que indicam a coluna da praça/destino. */
const DEST =
  /destino|praca|cidade|municipio|localidade|regiao|rota|\buf\b|estado|faixa de cep|\bcep\b|abrangencia|trecho/;
/** Rótulos de linha que valem para a tabela toda (valores gerais). */
const GENERIC =
  /^(geral|gerais|todos|todas|brasil|padrao|tabela|valor|valores|taxas|demais|todas as pracas|todos os destinos)$/;

export const UFS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
];

export type Classified =
  | { kind: "field"; family: string; field: (c: Ctx) => string; label: string }
  | { kind: "band"; weight: number; label: string }
  | { kind: "dest"; label: string };

/** Faixa de peso no rótulo: "até 10 kg", "0 a 10 kg", "11-20kg", "de 1 a 2 t". */
export function bandOf(label: string): number | "excess" | null {
  const n = normalize(label);
  const weighty = /\bkg\b|\bkgs\b|quilo|\bton\b|tonelada|\bt\b|\bpeso\b|\bfaixa\b/.test(n);
  const numbers = [...label.matchAll(new RegExp(NUMBER.replaceAll("-?", ""), "g"))]
    .map((m) => parseNumber(m[0]))
    .filter((v): v is number => v !== null && v >= 0);
  if (/acima|excedente|exced|mais de|superior|adicional|\bapos\b/.test(n))
    return weighty || numbers.length ? "excess" : null;
  if (
    /(por|cada|p) (fracao (de )?)?100 ?kg|fracao|rs (100 )?kg|por kg|\bkg m\b|\bm3\b|%|\bcte\b/.test(
      n,
    )
  )
    return null;
  if (!numbers.length) return null;
  const range = /^\D*\d[\d.,]*\s*(a|ate|-|–|à)\s*\d/i.test(label) || /\bate\b/.test(n);
  if (!weighty && !range) return null;
  const upper = Math.max(...numbers);
  if (upper <= 0) return null;
  return /\bton\b|tonelada|\bt\b/.test(n) && upper < 100 ? upper * 1000 : upper;
}

/** Classifica um rótulo (cabeçalho de coluna ou de linha). */
export function classify(label: string): Classified | null {
  const n = normalize(label);
  if (!n || cellNumber(label)) return null;
  const family = FAMILIES.find((f) => f.test.test(n));
  if (!family || family.key === "frete_peso" || family.key === "minimo") {
    const band = bandOf(label);
    if (typeof band === "number" && !(family?.key === "minimo"))
      return { kind: "band", weight: band, label };
    if (band === "excess") {
      const fp = FAMILIES.find((f) => f.key === "frete_peso");
      if (fp) return { kind: "field", family: fp.key, field: fp.pick, label };
    }
  }
  if (family) {
    const min = MIN.test(n);
    return {
      kind: "field",
      family: family.key,
      label,
      field: (c) => family.pick({ ...c, min: c.min || min }),
    };
  }
  if (DEST.test(n)) return { kind: "dest", label };
  return null;
}

// ---------------------------------------------------------------- unidades

const isPercentField = (field: string) => fieldUnit(field).startsWith("%");
const round = (n: number) => String(Math.round(n * 1e6) / 1e6);

type Converted = { value: string; note?: string } | { skip: true } | { error: string };

/** Converte o valor lido para a unidade do campo do cadastro. */
export function convert(field: string, num: CellNumber, context: string): Converted {
  const unit = normalize(`${context} ${num.unit}`);
  let v = num.value;
  const notes: string[] = [];
  if (v < 0) return { error: "valor negativo" };
  if (field === CUBAGE_FIELD) {
    if (v > 0 && v < 1) return { value: round(v * 1000), note: "convertido de t/m³ para kg/m³" };
    if (v < 50) return { skip: true };
    return { value: round(v) };
  }
  if (isPercentField(field)) {
    if (num.money) return { error: "veio em R$, mas o campo é percentual" };
    if (!num.percent && v > 0 && v < 0.01) {
      v *= 100;
      notes.push("convertido de fração para %");
    }
    if (v > 100) return { error: "percentual acima de 100%" };
    return { value: round(v), ...(notes.length ? { note: notes.join("; ") } : {}) };
  }
  if (num.percent) return { error: "veio em %, mas o campo é em R$" };
  if (field === "FRETE PESO (GATILHO)") {
    if (/\bton\b|tonelada|\bt\b/.test(unit))
      return { value: round(v / 1000), note: "convertido de R$/t para R$/kg" };
    if (/100 ?kg/.test(unit))
      return { value: round(v / 100), note: "convertido de R$/100 kg para R$/kg" };
  }
  if (field === "PEDÁGIO" || field === "EMEX (R$/100KG)") {
    if (/\bton\b|tonelada/.test(unit))
      return { value: round(v / 10), note: "convertido de R$/t para R$ por 100 kg" };
    if (/(por|p|rs) kg\b/.test(unit) && !/100 ?kg/.test(unit))
      return { value: round(v * 100), note: "convertido de R$/kg para R$ por 100 kg" };
    if (/\bcte\b|ct e|conhecimento|despacho|\bfixo\b/.test(unit))
      return {
        value: round(v),
        note: "a tabela cobra por CT-e: ajuste a regra do pedágio para valor fixo",
      };
  }
  return { value: round(v) };
}

// ---------------------------------------------------------------- estrutura

const textOfRow = (row: Cell[]) =>
  row
    .map((c) => c.text)
    .filter(Boolean)
    .join(" | ");
const center = (c: Cell) => (c.x0 + c.x1) / 2;

/** Coluna do cabeçalho em que a célula cai (maior sobreposição ou centro mais próximo). */
function columnOf<T extends Cell>(cell: Cell, header: T[], strict = false): T | undefined {
  let best: T | undefined;
  let score = 0;
  for (const h of header) {
    const overlap = Math.min(cell.x1, h.x1) - Math.max(cell.x0, h.x0);
    if (overlap > score) {
      score = overlap;
      best = h;
    }
  }
  if (best || strict) return best;
  let dist = Infinity;
  for (const h of header) {
    const d = Math.abs(center(cell) - center(h));
    const reach = Math.max(h.x1 - h.x0, cell.x1 - cell.x0, 1) * 1.5;
    if (d < dist && d <= reach) {
      dist = d;
      best = h;
    }
  }
  return best;
}

type HeaderCol = Cell & { cls: Classified | null };

function headerOf(row: Cell[]): HeaderCol[] {
  return row.filter((c) => c.text.trim()).map((c) => ({ ...c, cls: classify(c.text) }));
}
const valueCols = (h: HeaderCol[]) => h.filter((c) => c.cls && c.cls.kind !== "dest");

/** Junta uma linha de cabeçalho quebrada em duas (comum em PDF). */
function mergeRows(a: Cell[], b: Cell[]): Cell[] {
  const out = a.map((c) => ({ ...c }));
  for (const c of b) {
    const target = columnOf(c, out, true);
    if (target) {
      target.text = `${target.text} ${c.text}`.trim();
      target.x0 = Math.min(target.x0, c.x0);
      target.x1 = Math.max(target.x1, c.x1);
    } else out.push({ ...c });
  }
  return out.sort((p, q) => p.x0 - q.x0);
}

const numericCells = (row: Cell[]) => row.filter((c) => cellNumber(c.text));
const allText = (row: Cell[]) => row.length > 0 && row.every((c) => !cellNumber(c.text));

function stateOf(label: string) {
  const tokens = label.toUpperCase().split(/[^A-Z]+/);
  return [...tokens].reverse().find((t) => UFS.includes(t)) ?? "";
}

class Collector {
  defaults: Record<string, ImportedValue> = {};
  bands: WeightBand[] = [];
  regions = new Map<string, ImportedRegion>();
  unknown: UnknownLine[] = [];
  warnings: string[] = [];

  region(label: string, source: string, state = "") {
    const key = normalize(label);
    let r = this.regions.get(key);
    if (!r) {
      r = { label: label.trim(), state: state || stateOf(label), values: {}, bands: [], source };
      this.regions.set(key, r);
    }
    return r;
  }

  put(
    target: Record<string, ImportedValue>,
    field: string,
    num: CellNumber,
    context: string,
    source: string,
  ) {
    const c = convert(field, num, context);
    if ("skip" in c) return false;
    if ("error" in c) {
      this.warnings.push(`${field}: ${c.error} (${source}).`);
      return true;
    }
    const old = target[field];
    if (old && old.value !== c.value) {
      this.warnings.push(
        `${field}: valores diferentes na tabela (${old.value} e ${c.value}); ficou o primeiro (${old.source}).`,
      );
      return true;
    }
    if (!old) target[field] = { value: c.value, source, ...(c.note ? { note: c.note } : {}) };
    return true;
  }

  band(list: WeightBand[], weight: number, value: number) {
    if (!list.some((b) => Number(b.weight) === weight))
      list.push({ weight: round(weight), value: round(value) });
  }
}

/** Valor para um rótulo classificado (campo ou faixa), na região ou nos valores gerais. */
function assign(
  out: Collector,
  cls: Classified,
  num: CellNumber,
  context: string,
  source: string,
  region: ImportedRegion | null,
) {
  if (cls.kind === "band") {
    if (num.percent) return false;
    out.band(region ? region.bands : out.bands, cls.weight, num.value);
    return true;
  }
  if (cls.kind !== "field") return false;
  const ctx = normalize(`${cls.label} ${context}`);
  const field = cls.field({
    min: false,
    percent: num.percent || /%|percentual/.test(ctx),
    money: num.money || /\brs\b|reais|valor fixo|por cte/.test(ctx),
  });
  return out.put(
    region ? region.values : out.defaults,
    field,
    num,
    `${cls.label} ${context}`,
    source,
  );
}

// ---------------------------------------------------------------- layouts

/** Melhor cabeçalho que começa na linha i (ela sozinha ou junto com as 2 seguintes). */
function headerAt(rows: Cell[][], i: number, used: Set<number>) {
  const row = rows[i] ?? [];
  if (used.has(i) || !allText(row)) return null;
  let cells = row;
  let header = headerOf(row);
  let headerRows = [i];
  for (let k = i + 1; k <= i + 2; k++) {
    const next = rows[k];
    if (!next || !allText(next) || used.has(k)) break;
    cells = mergeRows(cells, next);
    const merged = headerOf(cells);
    if (valueCols(merged).length > valueCols(header).length) {
      header = merged;
      headerRows = Array.from({ length: k - i + 1 }, (_, n) => i + n);
    }
  }
  return valueCols(header).length >= 2 ? { header, headerRows } : null;
}

/** Matriz com uma linha por praça: cabeçalho com faixas/taxas nas colunas. */
function columnMatrix(rows: Cell[][], used: Set<number>, sheet: string, out: Collector) {
  for (let i = 0; i < rows.length; i++) {
    if (used.has(i)) continue;
    // Cabeçalho quebrado em até 3 linhas (comum em PDF): junta se reconhecer mais colunas.
    const best = headerAt(rows, i, used);
    if (!best) continue;
    const later = headerAt(rows, i + 1, used);
    if (later && valueCols(later.header).length > valueCols(best.header).length) continue;
    const { header, headerRows } = best;
    const cols = valueCols(header);
    if (cols.length < 2) continue;
    const destCols = header.filter(
      (c) => c.cls?.kind === "dest" && !/origem/.test(normalize(c.text)),
    );
    const dataRows: number[] = [];
    let gap = 0;
    for (let j = headerRows.at(-1)! + 1; j < rows.length; j++) {
      const data = rows[j] ?? [];
      if (!data.length) {
        if (++gap > 1) break;
        continue;
      }
      const hits = numericCells(data).filter((c) => {
        const col = columnOf(c, header);
        return col?.cls && col.cls.kind !== "dest";
      });
      if (!hits.length) {
        if (allText(data) && valueCols(headerOf(data)).length >= 2) break;
        if (++gap > 1) break;
        continue;
      }
      gap = 0;
      dataRows.push(j);
    }
    if (!dataRows.length) continue;
    headerRows.forEach((r) => used.add(r));
    for (const j of dataRows) {
      used.add(j);
      const data = rows[j] ?? [];
      const source = `${sheet}, linha ${j + 1}`;
      const labelCells = data.filter((c) => {
        if (cellNumber(c.text) && !UFS.includes(c.text.trim().toUpperCase())) {
          const col = columnOf(c, header);
          return Boolean(col && destCols.includes(col));
        }
        const col = columnOf(c, header);
        return !col || col.cls?.kind === "dest" || !col.cls;
      });
      const preferred = destCols.length
        ? labelCells.filter((c) => {
            const col = columnOf(c, header);
            return col ? destCols.includes(col) : false;
          })
        : labelCells;
      const label = (preferred.length ? preferred : labelCells)
        .map((c) => c.text.trim())
        .join(" - ");
      const ufCol = header.find(
        (c) => c.cls?.kind === "dest" && /\buf\b|estado/.test(normalize(c.text)),
      );
      const ufCell = ufCol ? data.find((c) => columnOf(c, header) === ufCol) : undefined;
      const region =
        !label || GENERIC.test(normalize(label))
          ? null
          : out.region(label, source, ufCell?.text.trim().toUpperCase());
      for (const c of data) {
        const num = cellNumber(c.text);
        const col = columnOf(c, header);
        if (!col?.cls || col.cls.kind === "dest") continue;
        if (!num) {
          if (NOT_CHARGED.test(normalize(c.text))) continue;
          continue;
        }
        assign(out, col.cls, num, "", source, region);
      }
    }
  }
}

/** Matriz transposta: uma coluna por praça e linhas com faixas/taxas. */
function rowMatrix(rows: Cell[][], used: Set<number>, sheet: string, out: Collector) {
  const labeled = (row: Cell[]) => {
    const first = row.find((c) => !cellNumber(c.text));
    const cls = first ? classify(first.text) : null;
    const nums = row.filter((c) => c !== first && cellNumber(c.text) && first && c.x0 >= first.x0);
    return cls && cls.kind !== "dest" && first && nums.length >= 2 ? { first, cls, nums } : null;
  };
  for (let i = 0; i < rows.length; i++) {
    if (used.has(i) || !labeled(rows[i] ?? [])) continue;
    const block: number[] = [];
    let j = i;
    while (j < rows.length && !used.has(j) && (labeled(rows[j] ?? []) || !(rows[j] ?? []).length)) {
      if ((rows[j] ?? []).length) block.push(j);
      j++;
    }
    if (block.length < 2) continue;
    // Cabeçalho: linha de texto logo acima, com nomes sobre as colunas de valores.
    let headerIndex = -1;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const r = rows[k] ?? [];
      if (r.length >= 2 && allText(r)) {
        headerIndex = k;
        break;
      }
    }
    if (headerIndex < 0) continue;
    const header = (rows[headerIndex] ?? []).map((c) => ({ ...c, cls: classify(c.text) }));
    const regionCols = header.filter((c) => !c.cls || c.cls.kind === "dest");
    const firstLabel = labeled(rows[block[0]!] ?? [])!.first;
    const targets = regionCols.filter((c) => c.x0 > firstLabel.x0 || center(c) > firstLabel.x1);
    if (!targets.length) continue;
    used.add(headerIndex);
    for (const r of block) {
      used.add(r);
      const hit = labeled(rows[r] ?? [])!;
      const source = `${sheet}, linha ${r + 1}`;
      for (const c of hit.nums) {
        const col = columnOf(c, targets);
        if (!col) continue;
        const num = cellNumber(c.text)!;
        const label = col.text.trim();
        const region = GENERIC.test(normalize(label))
          ? null
          : out.region(label, `${sheet}, coluna ${label}`);
        assign(out, hit.cls, num, "", source, region);
      }
    }
  }
}

type Token = { kind: "text"; text: string } | { kind: "num"; num: CellNumber; raw: string };

function tokens(row: Cell[]): Token[] {
  const out: Token[] = [];
  for (const cell of row) {
    const text = cell.text.trim();
    if (!text) continue;
    const whole = cellNumber(text);
    if (whole) {
      out.push({ kind: "num", num: whole, raw: text });
      continue;
    }
    // Faixa de peso inteira na célula ("até 10 kg") fica como texto.
    if (bandOf(text) !== null && !/:/.test(text)) {
      out.push({ kind: "text", text });
      continue;
    }
    // Texto com valores dentro ("GRIS: 0,15% (mín. R$ 4,50)").
    const re = new RegExp(String.raw`(R\$)?\s*(${NUMBER})\s*(%)?`, "gi");
    let last = 0;
    for (const m of text.matchAll(re)) {
      const before = text.slice(last, m.index);
      const after = text.slice((m.index ?? 0) + m[0].length);
      // Números colados em siglas ou faixas ("TRF 2", "100 kg") continuam texto.
      if (
        /[a-z]$/i.test(before) ||
        /^\s*m[³3]/i.test(after) ||
        (/^\s*(kg|t\b|ton)/i.test(after) &&
          !/^\s*kg\s*\/\s*m/i.test(after) &&
          /(at[ée]|\ba|\bde|acima de|-|–)\s*$/i.test(before))
      )
        continue;
      if (before.trim()) out.push({ kind: "text", text: before.trim() });
      const value = parseNumber(m[2] ?? "");
      if (value !== null)
        out.push({
          kind: "num",
          num: { value, percent: Boolean(m[3]), money: Boolean(m[1]), unit: "" },
          raw: m[0],
        });
      last = (m.index ?? 0) + m[0].length;
    }
    const rest = text.slice(last).trim();
    if (rest) out.push({ kind: "text", text: rest });
  }
  return out;
}

/** Lista de taxas: rótulo seguido do valor, na mesma linha. */
function keyValues(rows: Cell[][], used: Set<number>, sheet: string, out: Collector) {
  for (let i = 0; i < rows.length; i++) {
    if (used.has(i)) continue;
    const row = rows[i] ?? [];
    const list = tokens(row);
    if (!list.some((t) => t.kind === "num")) continue;
    const source = `${sheet}, linha ${i + 1}`;
    let pending: Classified | null = null;
    let context = "";
    let family = "";
    let assigned = false;
    for (let k = 0; k < list.length; k++) {
      const t = list[k]!;
      if (t.kind === "text") {
        const n = normalize(t.text);
        if (NOT_CHARGED.test(n)) {
          pending = null;
          continue;
        }
        // "mín." depois de uma taxa: o próximo número é o mínimo dela.
        if (
          pending === null &&
          family &&
          MIN.test(n) &&
          (n.split(" ").length <= 4 || /\b(min|minimo|minima)( de)?$/.test(n))
        ) {
          const fam = FAMILIES.find((f) => f.key === family);
          const minField = fam ? fam.pick({ min: true, percent: false, money: true }) : "";
          const target =
            minField && minField !== fam?.pick({ min: false, percent: false, money: true })
              ? minField
              : ["frete_valor", "frete_peso"].includes(family)
                ? MIN_FREIGHT_FIELD
                : "";
          if (target) {
            pending = {
              kind: "field",
              family: "min",
              label: t.text,
              field: () => target,
            };
            context = t.text;
          }
          continue;
        }
        const cls = classify(t.text);
        if (cls && cls.kind !== "dest") {
          pending = cls;
          context = "";
          family = cls.kind === "field" ? cls.family : "";
        } else if (pending) context = `${context} ${t.text}`;
        continue;
      }
      if (!pending) continue;
      const nextText = list[k + 1]?.kind === "text" ? (list[k + 1] as { text: string }).text : "";
      const unitContext = `${context} ${nextText && !classify(nextText) ? nextText : ""}`;
      const done = assign(out, pending, t.num, unitContext, source, null);
      if (done) {
        assigned = true;
        pending = null;
      }
    }
    if (!assigned && list.some((t) => t.kind === "text")) {
      const text = textOfRow(row);
      const onlyDates = !text.replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, "").match(/\d/);
      if (/[a-z]{3}/i.test(text) && !onlyDates && out.unknown.length < 80)
        out.unknown.push({ text, source });
    }
  }
}

/** Lê as abas/páginas e devolve os valores encontrados para o cadastro. */
export function parseFreightTable(sources: TableSource[]): TableImport {
  const out = new Collector();
  for (const source of sources) {
    const rows = source.rows.map((r) => r.filter((c) => c.text.trim()).sort((a, b) => a.x0 - b.x0));
    const used = new Set<number>();
    columnMatrix(rows, used, source.name, out);
    rowMatrix(rows, used, source.name, out);
    keyValues(rows, used, source.name, out);
  }
  const sortBands = (b: WeightBand[]) => b.sort((p, q) => Number(p.weight) - Number(q.weight));
  sortBands(out.bands);
  const regions = [...out.regions.values()].filter(
    (r) => Object.keys(r.values).length || r.bands.length,
  );
  regions.forEach((r) => sortBands(r.bands));
  if (!Object.keys(out.defaults).length && !out.bands.length && !regions.length)
    out.warnings.unshift(
      "Nenhuma taxa reconhecida. Confira se o arquivo tem texto (PDF escaneado não tem) e os nomes das taxas.",
    );
  return {
    defaults: out.defaults,
    bands: out.bands,
    regions,
    unknown: out.unknown,
    warnings: out.warnings,
  };
}

/** Planilha (linhas de texto) no formato de células com posição. */
export const gridToCells = (rows: string[][]): Cell[][] =>
  rows.map((r) =>
    r.map((text, i) => ({ text: text ?? "", x0: i, x1: i + 1 })).filter((c) => c.text.trim()),
  );

// ---------------------------------------------------------------- praças

export type SquareLike = { id: string; name: string; state: string; code?: string | null };

const STOP = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "praca", "regiao", "cidade"]);
const words = (s: string) =>
  normalize(s)
    .split(" ")
    .filter((w) => w && !STOP.has(w) && !UFS.includes(w.toUpperCase()));

/** Praça cadastrada que corresponde ao rótulo lido (ou null se nenhuma ou empate). */
export function matchSquare(region: { label: string; state: string }, squares: SquareLike[]) {
  const label = normalize(region.label);
  const lw = new Set(words(region.label));
  // Palavras repetidas em todas as praças (ex.: o nome da transportadora) não distinguem nada.
  const shared =
    squares.length > 1
      ? words(squares[0]!.name).filter((w) => squares.every((sq) => words(sq.name).includes(w)))
      : [];
  let best: SquareLike | null = null;
  let bestScore = 0;
  let tie = false;
  for (const sq of squares) {
    if (region.state && sq.state && region.state !== sq.state.toUpperCase()) continue;
    let score = 0;
    if (
      sq.code &&
      normalize(sq.code) &&
      (label === normalize(sq.code) || lw.has(normalize(sq.code)))
    )
      score = 3;
    const sw = words(sq.name).filter((w) => !shared.includes(w));
    if (normalize(sq.name) === label) score = Math.max(score, 3);
    if (sw.length) {
      const common = sw.filter((w) => lw.has(w)).length;
      const ratio = common / Math.max(sw.length, lw.size || 1);
      if (common) score = Math.max(score, 1 + ratio);
    } else if (!lw.size && region.state && sq.state.toUpperCase() === region.state)
      score = Math.max(score, 1.5);
    if (score > bestScore) {
      best = sq;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) tie = true;
  }
  return bestScore >= 1.5 && !tie ? best : null;
}

/** Campos reconhecíveis (para mostrar no resumo). */
export const IMPORTABLE_FIELDS = COMMERCIAL_FIELDS;
