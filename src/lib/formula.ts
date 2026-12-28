/**
 * Fórmulas no formato do Excel em português para as regras de cálculo personalizadas.
 *
 * Interpretador próprio (tokenizador + parser descendente): nada da fórmula é executado como
 * código. Aceita números (0,5 ou 0.5), campos da Tabela Comercial entre colchetes
 * ([FRETE PESO (GATILHO)]), variáveis do CT-e (PESO, NF…), operadores + - * / ^, comparações
 * = <> < > <= >=, e as funções SE, E, OU, NÃO, MÁXIMO, MÍNIMO, ARRED, ARREDONDAR.PARA.CIMA,
 * ARREDONDAR.PARA.BAIXO e ABS. O separador de argumentos é ";" (como no Excel em português).
 */

export const FORMULA_VARIABLES = {
  PESO: "peso considerado no cálculo (real ou taxado, conforme a tabela), em kg",
  PESO_REAL: "peso real do CT-e, em kg",
  PESO_CUBADO: "peso cubado (m³ × fator de cubagem), em kg",
  M3: "cubagem do CT-e, em m³",
  NF: "valor da mercadoria (NF), em R$",
  FRETE_PESO: "Frete Peso já calculado (não vale dentro do próprio Frete Peso)",
  FRETE_VALOR: "Frete Valor já calculado (só nas taxas)",
  FRETE_BASE: "frete base (peso + valor, com o frete mínimo) (só nas taxas)",
  FRETE_SEM_IMPOSTO: "frete com as taxas, sem imposto (só nas taxas)",
} as const;
export type FormulaVariable = keyof typeof FORMULA_VARIABLES;

export const FORMULA_FUNCTIONS = [
  "SE",
  "E",
  "OU",
  "NÃO",
  "MÁXIMO",
  "MÍNIMO",
  "ARRED",
  "ARREDONDAR.PARA.CIMA",
  "ARREDONDAR.PARA.BAIXO",
  "ABS",
] as const;

type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: FormulaVariable }
  | { k: "field"; name: string }
  | { k: "neg"; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

type Token =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "field"; v: string }
  | { t: "op"; v: string }
  | { t: "("; v: "(" }
  | { t: ")"; v: ")" }
  | { t: ";"; v: ";" };

export class FormulaError extends Error {}

const strip = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();

/** Nomes de função sem acento, para aceitar MAXIMO e MÁXIMO. */
const FN = new Map(FORMULA_FUNCTIONS.map((f) => [strip(f), f]));

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || ((c === "," || c === ".") && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i;
      // Vírgula ou ponto só fazem parte do número quando seguidos de dígito ("100,5");
      // "100,(" deixa a vírgula para o aviso de separador.
      while (
        j < src.length &&
        (/[0-9]/.test(src[j]!) || (/[.,]/.test(src[j]!) && /[0-9]/.test(src[j + 1] ?? "")))
      )
        j++;
      const raw = src.slice(i, j);
      const n = Number(raw.replace(",", "."));
      if ((raw.match(/[.,]/g) ?? []).length > 1 || !Number.isFinite(n))
        throw new FormulaError(
          raw.includes(",")
            ? `Número inválido: ${raw}. Use ";" para separar os argumentos das funções (como no Excel) e vírgula só nos decimais.`
            : `Número inválido: ${raw}`,
        );
      out.push({ t: "num", v: n });
      i = j;
      continue;
    }
    if (c === "[") {
      const j = src.indexOf("]", i);
      if (j < 0) throw new FormulaError("Falta fechar o colchete de um campo ( ] ).");
      const name = src.slice(i + 1, j).trim();
      if (!name) throw new FormulaError("Campo vazio entre colchetes.");
      out.push({ t: "field", v: name });
      i = j + 1;
      continue;
    }
    if (/[A-Za-zÀ-ÿ_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-zÀ-ÿ0-9_.]/.test(src[j]!)) j++;
      out.push({ t: "name", v: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^=<>".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    if (c === "(" || c === ")" || c === ";") {
      out.push({ t: c, v: c } as Token);
      i++;
      continue;
    }
    if (c === ",")
      throw new FormulaError('Use ";" para separar os argumentos das funções (como no Excel).');
    throw new FormulaError(`Caractere não reconhecido: ${c}`);
  }
  return out;
}

const ARITY: Record<string, [number, number]> = {
  SE: [2, 3],
  E: [1, 30],
  OU: [1, 30],
  NÃO: [1, 1],
  MÁXIMO: [1, 30],
  MÍNIMO: [1, 30],
  ARRED: [1, 2],
  "ARREDONDAR.PARA.CIMA": [1, 2],
  "ARREDONDAR.PARA.BAIXO": [1, 2],
  ABS: [1, 1],
};

function parse(tokens: Token[]): Node {
  let p = 0;
  const peek = () => tokens[p];
  const take = () => tokens[p++];
  const isOp = (...ops: string[]) => {
    const t = peek();
    return t?.t === "op" && ops.includes(t.v);
  };

  const comparison = (): Node => {
    let a = additive();
    while (isOp("=", "<>", "<", ">", "<=", ">=")) {
      const op = String(take()!.v);
      a = { k: "bin", op, a, b: additive() };
    }
    return a;
  };
  const additive = (): Node => {
    let a = multiplicative();
    while (isOp("+", "-")) {
      const op = String(take()!.v);
      a = { k: "bin", op, a, b: multiplicative() };
    }
    return a;
  };
  const multiplicative = (): Node => {
    let a = power();
    while (isOp("*", "/")) {
      const op = String(take()!.v);
      a = { k: "bin", op, a, b: power() };
    }
    return a;
  };
  const power = (): Node => {
    const a = unary();
    if (isOp("^")) {
      take();
      return { k: "bin", op: "^", a, b: power() };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp("-")) {
      take();
      return { k: "neg", a: unary() };
    }
    if (isOp("+")) {
      take();
      return unary();
    }
    return primary();
  };
  const primary = (): Node => {
    const t = take();
    if (!t) throw new FormulaError("A fórmula terminou antes do esperado.");
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "field") return { k: "field", name: t.v };
    if (t.t === "(") {
      const inner = comparison();
      if (take()?.t !== ")") throw new FormulaError("Falta fechar um parêntese.");
      return inner;
    }
    if (t.t === "name") {
      const upper = strip(t.v);
      if (peek()?.t === "(") {
        const fn = FN.get(upper);
        if (!fn) throw new FormulaError(`Função desconhecida: ${t.v}`);
        take();
        const args: Node[] = [];
        if (peek()?.t !== ")") {
          args.push(comparison());
          while (peek()?.t === ";") {
            take();
            args.push(comparison());
          }
        }
        if (take()?.t !== ")") throw new FormulaError(`Falta fechar o parêntese de ${fn}.`);
        const [min, max] = ARITY[fn]!;
        if (args.length < min || args.length > max)
          throw new FormulaError(`${fn} recebeu ${args.length} argumento(s).`);
        return { k: "call", fn, args };
      }
      if (upper === "VERDADEIRO") return { k: "num", v: 1 };
      if (upper === "FALSO") return { k: "num", v: 0 };
      if (upper in FORMULA_VARIABLES) return { k: "var", name: upper as FormulaVariable };
      throw new FormulaError(
        `Nome desconhecido: ${t.v}. Campos da aba 1 vão entre colchetes, ex.: [FRETE MÍNIMO].`,
      );
    }
    throw new FormulaError(`Símbolo fora do lugar: ${t.v}`);
  };

  const node = comparison();
  if (p < tokens.length) throw new FormulaError(`Símbolo fora do lugar: ${tokens[p]!.v}`);
  return node;
}

export type CompiledFormula = { node: Node; variables: Set<FormulaVariable>; fields: Set<string> };

/** Lê a fórmula (com ou sem "=" no início). Lança FormulaError com a explicação. */
export function compileFormula(src: string): CompiledFormula {
  const text = src.trim().replace(/^=/, "");
  if (!text.trim()) throw new FormulaError("Escreva a fórmula.");
  if (text.length > 1000) throw new FormulaError("Fórmula longa demais (máx. 1000 caracteres).");
  const node = parse(tokenize(text));
  const variables = new Set<FormulaVariable>();
  const fields = new Set<string>();
  const walk = (n: Node) => {
    if (n.k === "var") variables.add(n.name);
    else if (n.k === "field") fields.add(n.name);
    else if (n.k === "neg") walk(n.a);
    else if (n.k === "bin") {
      walk(n.a);
      walk(n.b);
    } else if (n.k === "call") n.args.forEach(walk);
  };
  walk(node);
  return { node, variables, fields };
}

const cache = new Map<string, CompiledFormula | FormulaError>();
function cached(src: string): CompiledFormula {
  let hit = cache.get(src);
  if (!hit) {
    try {
      hit = compileFormula(src);
    } catch (e) {
      hit = e instanceof FormulaError ? e : new FormulaError(String(e));
    }
    if (cache.size > 500) cache.clear();
    cache.set(src, hit);
  }
  if (hit instanceof FormulaError) throw hit;
  return hit;
}

/**
 * Erro da fórmula para mostrar na tela, ou "" quando está correta. Confere também os campos
 * (devem existir na aba 1) e as variáveis permitidas naquele ponto do cálculo.
 */
export function formulaError(
  src: string,
  knownFields: readonly string[],
  allowed: readonly FormulaVariable[],
): string {
  try {
    const f = cached(src);
    const known = new Set(knownFields.map(strip));
    const unknown = [...f.fields].filter((name) => !known.has(strip(name)));
    if (unknown.length) return `Campo que não existe na aba 1: [${unknown[0]}].`;
    const blocked = [...f.variables].filter((v) => !allowed.includes(v));
    if (blocked.length)
      return `${blocked[0]} não pode ser usado nesta regra (${FORMULA_VARIABLES[blocked[0]!]}).`;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Campos da aba 1 usados pela fórmula, como escritos (vazio se ela tiver erro). */
export function formulaFields(src: string): Set<string> {
  try {
    return cached(src).fields;
  } catch {
    return new Set();
  }
}

/** Variáveis usadas pela fórmula (vazio se ela tiver erro). */
export function formulaVariables(src: string): Set<FormulaVariable> {
  try {
    return cached(src).variables;
  } catch {
    return new Set();
  }
}

const round = (x: number, d: number, mode: "round" | "up" | "down") => {
  const f = 10 ** Math.trunc(d);
  const v = x * f;
  // Como no Excel: CIMA/BAIXO afastam/aproximam de zero.
  const r =
    mode === "round"
      ? Math.sign(v) * Math.round(Math.abs(v) + Number.EPSILON)
      : mode === "up"
        ? Math.sign(v) * Math.ceil(Math.abs(v) - 1e-9)
        : Math.sign(v) * Math.floor(Math.abs(v) + 1e-9);
  return r / f;
};

/**
 * Calcula a fórmula. Campos sem valor na aba 1 valem 0. Lança FormulaError em erro de
 * sintaxe ou divisão por zero.
 */
export function evaluateFormula(
  src: string,
  vars: Partial<Record<FormulaVariable, number>>,
  field: (name: string) => number | null,
): number {
  const { node } = cached(src);
  const ev = (n: Node): number => {
    switch (n.k) {
      case "num":
        return n.v;
      case "var":
        return vars[n.name] ?? 0;
      case "field":
        return field(n.name) ?? 0;
      case "neg":
        return -ev(n.a);
      case "bin": {
        const a = ev(n.a);
        const b = ev(n.b);
        switch (n.op) {
          case "+":
            return a + b;
          case "-":
            return a - b;
          case "*":
            return a * b;
          case "/":
            if (b === 0) throw new FormulaError("Divisão por zero.");
            return a / b;
          case "^":
            return a ** b;
          case "=":
            return Number(Math.abs(a - b) < 1e-9);
          case "<>":
            return Number(Math.abs(a - b) >= 1e-9);
          case "<":
            return Number(a < b);
          case ">":
            return Number(a > b);
          case "<=":
            return Number(a <= b);
          case ">=":
            return Number(a >= b);
        }
        throw new FormulaError(`Operador inválido: ${n.op}`);
      }
      case "call": {
        const args = n.args;
        switch (n.fn) {
          case "SE":
            return ev(args[0]!) !== 0 ? ev(args[1]!) : args[2] ? ev(args[2]) : 0;
          case "E":
            return Number(args.every((a) => ev(a) !== 0));
          case "OU":
            return Number(args.some((a) => ev(a) !== 0));
          case "NÃO":
            return Number(ev(args[0]!) === 0);
          case "MÁXIMO":
            return Math.max(...args.map(ev));
          case "MÍNIMO":
            return Math.min(...args.map(ev));
          case "ARRED":
            return round(ev(args[0]!), args[1] ? ev(args[1]) : 0, "round");
          case "ARREDONDAR.PARA.CIMA":
            return round(ev(args[0]!), args[1] ? ev(args[1]) : 0, "up");
          case "ARREDONDAR.PARA.BAIXO":
            return round(ev(args[0]!), args[1] ? ev(args[1]) : 0, "down");
          case "ABS":
            return Math.abs(ev(args[0]!));
        }
        throw new FormulaError(`Função inválida: ${n.fn}`);
      }
    }
  };
  const result = ev(node);
  if (!Number.isFinite(result)) throw new FormulaError("O resultado não é um número.");
  return result;
}
