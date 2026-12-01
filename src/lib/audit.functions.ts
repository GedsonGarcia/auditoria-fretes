import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  mutationSchema,
  squareImportSchema,
  squareUpdateSchema,
  squareDeleteSchema,
} from "./audit-schemas";
import { buildInvoices, invoiceSheetSchema, type CteLookup } from "./invoice-sheet";

export const readAuditData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const activation = await supabase.rpc("audit_activate_account");
    if (activation.error) throw new Error("Não foi possível verificar o acesso.");
    const roleResult = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (roleResult.error) throw new Error("Não foi possível verificar as permissões.");
    const roles = roleResult.data.map((r) => r.role);
    const [carriers, branches, squares, versions, invoices, items, access, localities] =
      await Promise.all([
        supabase.from("carriers").select("*").order("legal_name"),
        supabase.from("branches").select("*").order("name"),
        supabase.from("freight_squares").select("*").order("name"),
        supabase
          .from("freight_table_versions")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase.from("invoices").select("*").order("created_at", { ascending: false }),
        supabase.from("invoice_items").select("*"),
        supabase.from("audit_access_grants").select("*").order("name"),
        supabase
          .from("freight_square_localities")
          .select("id,square_id,name,position")
          .order("position"),
      ]);
    if (
      [carriers, branches, squares, versions, invoices, items, access, localities].some(
        (r) => r.error,
      )
    )
      throw new Error("Não foi possível carregar os registros. Tente novamente.");
    return {
      roles,
      carriers: carriers.data ?? [],
      branches: branches.data ?? [],
      squares: squares.data ?? [],
      versions: versions.data ?? [],
      invoices: invoices.data ?? [],
      items: items.data ?? [],
      access: access.data ?? [],
      localities: localities.data ?? [],
    };
  });

export const saveAuditRecord = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => mutationSchema.parse(value))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const permission = await supabase.rpc(
      data.kind === "access" ? "has_role" : "audit_can_write",
      data.kind === "access" ? { _user_id: context.userId, _role: "admin" } : undefined,
    );
    if (permission.error || !permission.data)
      throw new Error("Seu perfil não possui permissão para alterar este cadastro.");
    let error;
    if (data.kind === "carrier") {
      const { id, ...value } = data.value;
      ({ error } = id
        ? await supabase.from("carriers").update(value).eq("id", id)
        : await supabase.from("carriers").insert(value));
    } else if (data.kind === "branch") {
      const { id, ...value } = data.value;
      ({ error } = id
        ? await supabase.from("branches").update(value).eq("id", id)
        : await supabase.from("branches").insert(value));
    } else if (data.kind === "version")
      ({ error } = await supabase
        .from("freight_table_versions")
        .insert({ ...data.value, status: "PENDENTE DE PARAMETRIZAÇÃO" }));
    else ({ error } = await supabase.from("audit_access_grants").upsert(data.value));
    if (error)
      throw new Error(
        error.code === "23505"
          ? "Este cadastro já existe. Confira o CNPJ ou código."
          : "Não foi possível salvar. Confira os campos e as permissões.",
      );
    return { saved: true };
  });

export const importInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => invoiceSheetSchema.parse(value))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const permission = await supabase.rpc("audit_can_write");
    if (permission.error || !permission.data)
      throw new Error("Seu perfil não possui permissão para importar faturas.");
    const [carriers, branches, invoices] = await Promise.all([
      supabase.from("carriers").select("id,cnpj").eq("active", true),
      supabase.from("branches").select("id,cnpj").eq("active", true),
      supabase.from("invoices").select("id,carrier_id,number"),
    ]);
    if (carriers.error || branches.error || invoices.error)
      throw new Error("Não foi possível conferir os cadastros.");

    // CT-es citados na planilha: por chave de 44 dígitos ou por número + raiz do CNPJ.
    const keys = new Set<string>();
    const numbersByRoot = new Map<string, Set<string>>();
    for (const bill of data.invoices)
      for (const ref of bill.ctes) {
        if (ref.length === 44) keys.add(ref);
        else {
          const root = bill.cnpj.slice(0, 8);
          numbersByRoot.set(root, (numbersByRoot.get(root) ?? new Set()).add(ref));
        }
      }
    const columns =
      "access_key,number,carrier_cnpj,payer_cnpj,sender_cnpj,recipient_cnpj,receivable";
    const chunks = <T>(list: T[]) =>
      Array.from({ length: Math.ceil(list.length / 300) }, (_, i) =>
        list.slice(i * 300, i * 300 + 300),
      );
    const queries = [
      ...chunks([...keys]).map((part) =>
        supabase.from("imported_ctes").select(columns).in("access_key", part),
      ),
      ...[...numbersByRoot].flatMap(([root, numbers]) =>
        chunks([...numbers]).map((part) =>
          supabase
            .from("imported_ctes")
            .select(columns)
            .like("carrier_cnpj", `${root}%`)
            .in("number", part),
        ),
      ),
    ];
    const found = await Promise.all(queries);
    if (found.some((r) => r.error)) throw new Error("Não foi possível buscar os CT-es importados.");
    const ctes = new Map<string, CteLookup>();
    for (const r of found)
      for (const row of r.data ?? [])
        ctes.set(row.access_key, {
          ...row,
          receivable: row.receivable === null ? null : Number(row.receivable),
        });

    const invoicedKeys = new Map<string, string>();
    const foundKeys = [...ctes.keys()];
    const numberById = new Map(invoices.data.map((i) => [i.id, i.number]));
    for (const part of chunks(foundKeys)) {
      const items = await supabase
        .from("invoice_items")
        .select("cte_key,invoice_id")
        .in("cte_key", part);
      if (items.error) throw new Error("Não foi possível conferir as faturas já importadas.");
      for (const item of items.data)
        if (item.cte_key)
          invoicedKeys.set(item.cte_key, numberById.get(item.invoice_id) ?? "já importada");
    }

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const built = buildInvoices(
      data.invoices,
      { carriers: carriers.data, branches: branches.data },
      [...ctes.values()],
      {
        today,
        existingInvoices: invoices.data,
        invoicedKeys,
      },
    );
    if (built.problems.length)
      throw new Error(
        [
          "Nenhuma fatura foi importada. Corrija e importe de novo:",
          ...built.problems.slice(0, 15),
          ...(built.problems.length > 15
            ? [`… e mais ${built.problems.length - 15} pendência(s).`]
            : []),
        ].join("\n"),
      );

    const payloadText = JSON.stringify(built.invoices);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payloadText));
    const content_hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const result = await supabase.rpc("audit_import_invoices", {
      payload: { file_name: data.file_name, content_hash, invoices: built.invoices },
    });
    if (result.error)
      throw new Error(
        result.error.code === "23505"
          ? "Esta planilha, fatura ou CT-e já foi importado. Nenhum registro foi duplicado."
          : "Não foi possível importar. Nenhum registro desta planilha foi salvo.",
      );
    return {
      count: result.data,
      ctes: built.invoices.reduce((n, i) => n + i.items.length, 0),
    };
  });

export const saveSquare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => squareImportSchema.parse(value))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("audit_save_square", {
      _name: data.name,
      _state: data.state,
      _carrier_id: data.carrier_id,
      _localities: data.localities,
    });
    if (result.error)
      throw new Error(
        result.error.code === "42501"
          ? "Seu perfil não possui permissão para cadastrar praças."
          : "Não foi possível salvar a praça. Nenhuma localidade foi alterada.",
      );
    return { id: result.data };
  });

export const updateSquare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => squareUpdateSchema.parse(value))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("audit_update_square", {
      _id: data.id,
      _name: data.name,
      _state: data.state,
      _carrier_id: data.carrier_id,
      ...(data.localities ? { _localities: data.localities } : {}),
    });
    if (result.error)
      throw new Error(
        {
          "42501": "Seu perfil não possui permissão para alterar praças.",
          "23505": "Já existe outra praça com este nome, UF e transportadora.",
          "23514": "Esta praça é usada em tabela de frete: a transportadora não pode ser trocada.",
          P0002: "Praça não encontrada. Atualize a tela.",
        }[result.error.code] ?? "Não foi possível salvar a edição. Nada foi alterado.",
      );
    return { id: result.data };
  });

export const deleteSquare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => squareDeleteSchema.parse(value))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("audit_delete_square", { _id: data.id });
    if (result.error)
      throw new Error(
        {
          "42501": "Seu perfil não possui permissão para excluir praças.",
          "23503":
            "Esta praça é usada em uma tabela de frete (praça ou região). Remova-a da tabela antes de excluir.",
          P0002: "Praça não encontrada. Atualize a tela.",
        }[result.error.code] ?? "Não foi possível excluir a praça. Nada foi alterado.",
      );
    return { deleted: true };
  });
