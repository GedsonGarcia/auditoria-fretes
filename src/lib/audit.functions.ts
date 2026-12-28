import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  mutationSchema,
  squareImportSchema,
  squareUpdateSchema,
  squareDeleteSchema,
  versionDeleteSchema,
  invoiceDeleteSchema,
} from "./audit-schemas";
import { invoiceSheetSchema } from "./invoice-sheet";
import { importInvoiceSheet } from "./invoice-import";
import { lookupImportedCtes, pendingItemRefs, resolveInvoiceItems } from "./invoice-pending";
import { readAllPages } from "./read-all";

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
        // O banco devolve no máximo 1.000 linhas por consulta: lê tudo em páginas
        // (com desempate pelo id, para nenhuma linha pular ou repetir entre páginas).
        readAllPages((from, to) =>
          supabase.from("carriers").select("*").order("legal_name").order("id").range(from, to),
        ),
        readAllPages((from, to) =>
          supabase.from("branches").select("*").order("name").order("id").range(from, to),
        ),
        readAllPages((from, to) =>
          supabase.from("freight_squares").select("*").order("name").order("id").range(from, to),
        ),
        readAllPages((from, to) =>
          supabase
            .from("freight_table_versions")
            .select("*")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        ),
        readAllPages((from, to) =>
          supabase
            .from("invoices")
            .select("*")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        ),
        readAllPages((from, to) =>
          supabase.from("invoice_items").select("*").order("id").range(from, to),
        ),
        readAllPages((from, to) =>
          supabase
            .from("audit_access_grants")
            .select("*")
            .order("name")
            .order("email")
            .range(from, to),
        ),
        readAllPages((from, to) =>
          supabase
            .from("freight_square_localities")
            .select("id,square_id,name,position")
            .order("position")
            .order("id")
            .range(from, to),
        ),
      ]);
    if (
      [carriers, branches, squares, versions, invoices, items, access, localities].some(
        (r) => r.error,
      )
    )
      throw new Error("Não foi possível carregar os registros. Tente novamente.");
    // CT-es da fatura que ainda não estavam importados: liga aos XMLs que já chegaram.
    // branch_id fica nulo enquanto o CT-e do item não foi importado.
    type Item = NonNullable<typeof items.data>[number];
    const itemRows = (items.data ?? []) as (Omit<Item, "branch_id"> & {
      branch_id: string | null;
    })[];
    const invoiceRows = invoices.data ?? [];
    const carrierRows = carriers.data ?? [];
    const pending = pendingItemRefs(itemRows, invoiceRows, carrierRows);
    const found = pending.length
      ? await lookupImportedCtes(
          supabase,
          pending.map((p) => p.ref),
        )
      : [];
    return {
      roles,
      carriers: carriers.data ?? [],
      branches: branches.data ?? [],
      squares: squares.data ?? [],
      versions: versions.data ?? [],
      invoices: invoices.data ?? [],
      items: resolveInvoiceItems(itemRows, invoiceRows, carrierRows, branches.data ?? [], found),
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
  .handler(async ({ data, context }) => importInvoiceSheet(context.supabase, data));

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

/**
 * Exclui uma versão antiga de tabela de frete (função audit_delete_version do banco, que
 * confere o perfil e religa a versão seguinte à anterior). Enquanto a função não existe no
 * banco, devolve a explicação em vez de um erro genérico.
 */
export const deleteVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => versionDeleteSchema.parse(value))
  .handler(async ({ data, context }) => {
    // Função ainda fora dos tipos gerados do banco (pedido ao Lovable, item 4).
    const rpc = context.supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ error: { code?: string } | null }>;
    const result = await rpc.call(context.supabase, "audit_delete_version", { _id: data.id });
    if (result.error)
      throw new Error(
        {
          "42501": "Seu perfil não possui permissão para excluir versões de tabela.",
          P0002: "Versão não encontrada. Atualize a tela.",
          PGRST202: VERSION_DELETE_UNAVAILABLE,
          "42883": VERSION_DELETE_UNAVAILABLE,
        }[result.error.code ?? ""] ?? "Não foi possível excluir a versão. Nada foi alterado.",
      );
    return { deleted: true };
  });

/**
 * Exclui uma fatura lançada errada, com os seus itens (função audit_delete_invoice do banco,
 * que confere o perfil). Os CT-es importados continuam no portal; a fatura corrigida pode ser
 * importada de novo com o mesmo número.
 */
export const deleteInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => invoiceDeleteSchema.parse(value))
  .handler(async ({ data, context }) => {
    // Função ainda fora dos tipos gerados do banco (pedido ao Lovable, item 10).
    const rpc = context.supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ error: { code?: string } | null }>;
    const result = await rpc.call(context.supabase, "audit_delete_invoice", { _id: data.id });
    if (result.error)
      throw new Error(
        {
          "42501": "Seu perfil não possui permissão para excluir faturas.",
          P0002: "Fatura não encontrada. Atualize a tela.",
          PGRST202: INVOICE_DELETE_UNAVAILABLE,
          "42883": INVOICE_DELETE_UNAVAILABLE,
        }[result.error.code ?? ""] ?? "Não foi possível excluir a fatura. Nada foi alterado.",
      );
    return { deleted: true };
  });

const INVOICE_DELETE_UNAVAILABLE =
  "A exclusão de faturas ainda não está habilitada no banco. Peça ao Lovable o item 10 de docs/pedido-banco-lovable.md.";

const VERSION_DELETE_UNAVAILABLE =
  "A exclusão de versões ainda não está habilitada no banco. Peça ao Lovable o item 4 de docs/pedido-banco-lovable.md.";
