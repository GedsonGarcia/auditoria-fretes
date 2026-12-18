import { z } from "zod";

/**
 * Leitura do XML autorizado do CT-e (cteProc, modelo 57) para a auditoria.
 * Só os dados usados na auditoria são extraídos; o XML não é guardado.
 * Nada é estimado: campo ausente no XML fica nulo.
 */

/** Raízes de CNPJ das empresas da Rede ANCORA aceitas como tomadoras do frete. */
export const ANCORA_CNPJ_ROOTS = [
  "05916095", // MG
  "07523452", // ES
  "07908936", // SC
  "08058705", // PR
  "08723151", // PE
  "09017015", // RJ
  "09330294", // DF/GO
  "11864942", // MT
  "14404395", // MS
  "15664953", // GO
  "17524352", // AL
] as const;

export const isAncoraCnpj = (cnpj: string | null | undefined) =>
  Boolean(
    cnpj &&
    cnpj.length === 14 &&
    (ANCORA_CNPJ_ROOTS as readonly string[]).includes(cnpj.slice(0, 8)),
  );

const money = z.number().finite().nullable();
const text = (max: number) => z.string().max(max).nullable();
const doc = z
  .string()
  .regex(/^(\d{11}|\d{14})$/)
  .nullable();
const uf = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .nullable();

/** CT-e pronto para gravar (mesmas colunas da tabela imported_ctes). */
export const importedCteSchema = z.object({
  access_key: z.string().regex(/^\d{44}$/),
  number: z.string().min(1).max(20),
  series: text(5),
  cte_type: text(2),
  issued_at: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Data de emissão inválida."),
  cfop: text(10),
  protocol_status: text(5),
  carrier_name: text(200),
  carrier_cnpj: doc,
  sender_name: text(200),
  sender_cnpj: doc,
  sender_email: text(200),
  sender_city: text(100),
  sender_state: uf,
  recipient_name: text(200),
  recipient_cnpj: doc,
  recipient_city: text(100),
  recipient_state: uf,
  /** CEP do destinatário (8 dígitos), usado na TDA por CEP. */
  recipient_cep: z
    .string()
    .regex(/^\d{8}$/)
    .nullable()
    .optional(),
  payer_name: text(200),
  payer_cnpj: doc,
  start_city: text(100),
  start_state: uf,
  end_city: text(100),
  end_state: uf,
  cargo_value: money,
  total_freight: money,
  receivable: money,
  quantities: z
    .array(
      z.object({ unit: z.string().max(5), type: z.string().max(60), value: z.number().finite() }),
    )
    .max(50),
  components: z.array(z.object({ name: z.string().max(100), value: z.number().finite() })).max(100),
  invoice_keys: z.array(z.string().regex(/^\d{44}$/)).max(2000),
  icms: z
    .object({
      cst: text(5),
      base: money,
      rate: money,
      value: money,
    })
    .nullable(),
});
export type ImportedCte = z.infer<typeof importedCteSchema>;

export type CteXmlResult = { ok: true; cte: ImportedCte } | { ok: false; error: string };

/**
 * Leitor de XML usado na leitura. No navegador é o DOMParser nativo; no servidor (Worker, sem
 * DOMParser) a rotina de importação por e-mail passa o leitor de `cte-xml.server.ts`.
 */
export type XmlParser = { parseFromString(source: string, type: "application/xml"): Document };

type El = Element;

/** Filho direto pelo nome local (ignora namespace). */
function child(el: El | null | undefined, name: string): El | null {
  if (!el) return null;
  for (const c of Array.from(el.children)) if (c.localName === name) return c;
  return null;
}
function children(el: El | null | undefined, name: string): El[] {
  return el ? Array.from(el.children).filter((c) => c.localName === name) : [];
}
function path(el: El | null | undefined, ...names: string[]): El | null {
  let current = el ?? null;
  for (const name of names) current = child(current, name);
  return current;
}
function str(el: El | null | undefined, ...names: string[]): string | null {
  const value = path(el, ...names)?.textContent?.trim();
  return value ? value : null;
}
function num(el: El | null | undefined, ...names: string[]): number | null {
  const raw = str(el, ...names);
  if (raw === null || !/^-?\d+(\.\d+)?$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
const docOf = (el: El | null) => str(el, "CNPJ") ?? str(el, "CPF");
const upperUf = (v: string | null) => (v && /^[A-Za-z]{2}$/.test(v) ? v.toUpperCase() : null);

/** Parte do CT-e (remetente, destinatário…) com o endereço no elemento informado. */
function party(el: El | null, address: string) {
  return {
    name: str(el, "xNome"),
    doc: docOf(el),
    email: str(el, "email"),
    city: str(el, address, "xMun"),
    state: upperUf(str(el, address, "UF")),
    cep: (() => {
      const cep = (str(el, address, "CEP") ?? "").replace(/\D/g, "");
      return cep.length === 8 ? cep : null;
    })(),
  };
}

/** ICMS do CT-e: o primeiro grupo dentro de imp/ICMS (ICMS00, ICMS20, ICMS45, ICMS90…). */
function readIcms(inf: El): ImportedCte["icms"] {
  const group = path(inf, "imp", "ICMS")?.children[0];
  if (!group) return null;
  const pick = (...names: string[]) => {
    for (const n of names) {
      const v = num(group, n);
      if (v !== null) return v;
    }
    return null;
  };
  return {
    cst: str(group, "CST") ?? (group.localName === "ICMSSN" ? "SN" : null),
    base: pick("vBC", "vBCOutraUF", "vBCSTRet"),
    rate: pick("pICMS", "pICMSOutraUF", "pICMSSTRet"),
    value: pick("vICMS", "vICMSOutraUF", "vICMSSTRet"),
  };
}

/**
 * Lê um XML de CT-e. Aceita só o XML autorizado (cteProc com protocolo cStat 100),
 * modelo 57, com uma empresa da Rede ANCORA como tomadora do frete.
 */
export function parseCteXml(xml: string, parser?: XmlParser): CteXmlResult {
  let dom: Document;
  try {
    dom = (parser ?? new DOMParser()).parseFromString(
      xml.replace(/^\uFEFF/, ""),
      "application/xml",
    );
  } catch {
    return { ok: false, error: "arquivo não é um XML válido" };
  }
  if (dom.getElementsByTagName("parsererror").length)
    return { ok: false, error: "arquivo não é um XML válido" };
  const root = dom.documentElement;
  if (!root) return { ok: false, error: "arquivo não é um XML válido" };
  if (root.localName === "procEventoCTe" || root.localName === "eventoCTe")
    return { ok: false, error: "XML de evento (cancelamento, carta de correção…), não de CT-e" };
  if (root.localName === "nfeProc" || root.localName === "NFe")
    return { ok: false, error: "XML de NF-e, não de CT-e" };
  if (root.localName === "CTe")
    return {
      ok: false,
      error: "XML sem o protocolo de autorização (use o XML autorizado, cteProc)",
    };
  if (root.localName !== "cteProc") return { ok: false, error: "XML não é de CT-e" };

  const inf = path(root, "CTe", "infCte");
  if (!inf) return { ok: false, error: "XML de CT-e sem o grupo infCte" };
  const prot = path(root, "protCTe", "infProt");
  const cStat = str(prot, "cStat");
  if (cStat !== "100")
    return {
      ok: false,
      error: cStat ? `CT-e não autorizado (situação ${cStat})` : "XML sem protocolo de autorização",
    };

  const ide = child(inf, "ide");
  if (str(ide, "mod") !== "57") return { ok: false, error: "não é CT-e modelo 57" };
  const key = (str(prot, "chCTe") ?? inf.getAttribute("Id")?.replace(/^CTe/, "") ?? "").trim();
  if (!/^\d{44}$/.test(key)) return { ok: false, error: "chave de acesso inválida" };

  const rem = party(child(inf, "rem"), "enderReme");
  const exped = party(child(inf, "exped"), "enderExped");
  const receb = party(child(inf, "receb"), "enderReceb");
  const dest = party(child(inf, "dest"), "enderDest");
  const toma4 = child(ide, "toma4");
  const tomaCode = str(ide, "toma3", "toma") ?? str(toma4, "toma");
  const payer =
    tomaCode === "0"
      ? rem
      : tomaCode === "1"
        ? exped
        : tomaCode === "2"
          ? receb
          : tomaCode === "3"
            ? dest
            : party(toma4, "enderToma");
  if (!isAncoraCnpj(payer.doc))
    return {
      ok: false,
      error: `a tomadora do frete não é a Rede ANCORA (${payer.name ?? payer.doc ?? "não informada"})`,
    };

  const emit = child(inf, "emit");
  const vPrest = child(inf, "vPrest");
  const norm = child(inf, "infCTeNorm");
  const carga = child(norm, "infCarga");
  const nCT = str(ide, "nCT")?.replace(/^0+(?=\d)/, "") ?? null;
  const issuedAt = str(ide, "dhEmi");
  if (!nCT || !issuedAt) return { ok: false, error: "XML sem número ou data de emissão" };

  const quantities = children(carga, "infQ").flatMap((q) => {
    const value = num(q, "qCarga");
    return value === null
      ? []
      : [{ unit: str(q, "cUnid") ?? "", type: (str(q, "tpMed") ?? "").toUpperCase(), value }];
  });
  const components = children(vPrest, "Comp").flatMap((c) => {
    const value = num(c, "vComp");
    const name = str(c, "xNome");
    return value === null || !name ? [] : [{ name: name.toUpperCase(), value }];
  });
  const invoiceKeys = children(child(norm, "infDoc"), "infNFe")
    .map((n) => str(n, "chave") ?? "")
    .filter((k) => /^\d{44}$/.test(k));

  const cte: ImportedCte = {
    access_key: key,
    number: nCT,
    series: str(ide, "serie"),
    cte_type: str(ide, "tpCTe"),
    issued_at: issuedAt,
    cfop: str(ide, "CFOP"),
    protocol_status: cStat,
    carrier_name: str(emit, "xNome"),
    carrier_cnpj: docOf(emit),
    sender_name: rem.name,
    sender_cnpj: rem.doc,
    sender_email: rem.email,
    sender_city: rem.city,
    sender_state: rem.state,
    recipient_name: dest.name,
    recipient_cnpj: dest.doc,
    recipient_city: dest.city,
    recipient_state: dest.state,
    recipient_cep: dest.cep,
    payer_name: payer.name,
    payer_cnpj: payer.doc,
    start_city: str(ide, "xMunIni"),
    start_state: upperUf(str(ide, "UFIni")),
    end_city: str(ide, "xMunFim"),
    end_state: upperUf(str(ide, "UFFim")),
    cargo_value: num(carga, "vCarga"),
    total_freight: num(vPrest, "vTPrest"),
    receivable: num(vPrest, "vRec"),
    quantities,
    components,
    invoice_keys: [...new Set(invoiceKeys)],
    icms: readIcms(inf),
  };
  const checked = importedCteSchema.safeParse(cte);
  return checked.success
    ? { ok: true, cte: checked.data }
    : { ok: false, error: `campo fora do padrão (${checked.error.issues[0]?.path.join(".")})` };
}
