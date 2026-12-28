import { z } from "zod";
import { MAX_FEE_LIST, tdaEntrySchema, tdeEntrySchema, trtEntrySchema } from "./fee-lists";
import { leadTimeEntrySchema } from "./lead-times";

const text = z.string().trim().min(1, "Preencha os campos obrigatórios.").max(200);
export const cnpjSchema = z.string().transform((v) => v.replace(/\D/g, "")).refine((v) => /^\d{14}$/.test(v), "Informe um CNPJ com 14 dígitos.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe uma data válida.").refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Data inválida.");
export const carrierSchema = z.object({ id: z.string().uuid().optional(), legal_name: text, cnpj: cnpjSchema, display_name: z.string().trim().max(200), active: z.boolean() });
export const branchSchema = z.object({ id: z.string().uuid().optional(), code: text, name: text, cnpj: cnpjSchema, city: text, state: z.string().toUpperCase().regex(/^[A-Z]{2}$/, "Informe a UF."), address: z.string().max(500), active: z.boolean() });
export const accessSchema = z.object({ email: z.string().trim().email().toLowerCase(), name: text, team: text, role: z.enum(["admin", "transportes", "consulta"]), active: z.boolean() });
export const squareImportSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da praça.").max(120),
  state: z.string().regex(/^[A-Z]{2}$/, "Selecione a UF."),
  carrier_id: z.string().uuid("Selecione a transportadora."),
  localities: z
    .array(z.string().trim().min(1).max(120))
    .min(1, "Nenhuma localidade encontrada na área de transferência.")
    .max(5000, "A lista passa do limite de 5.000 localidades."),
});
const commercialSchema = z.record(z.object({ value: z.number().nonnegative().nullable(), state: z.enum(["provided", "missing", "not_applicable"]) }));
const bandsSchema = z.array(z.object({ weight: z.number().positive(), value: z.number().nonnegative() }));
/** Valores por região (praça) dentro da mesma tabela de frete. */
const regionSchema = z.object({ square_id: z.string().uuid("Selecione a praça da região."), commercial: commercialSchema, weight_bands: bandsSchema });
export const squareUpdateSchema = squareImportSchema.extend({
  id: z.string().uuid(),
  /** Sem lista, mantém as localidades atuais e altera só nome, UF e transportadora. */
  localities: squareImportSchema.shape.localities.optional(),
});
export const squareDeleteSchema = z.object({ id: z.string().uuid() });
export const versionDeleteSchema = z.object({ id: z.string().uuid() });
export const invoiceDeleteSchema = z.object({ id: z.string().uuid() });
export const versionSchema = z.object({ carrier_id: z.string().uuid(), branch_id: z.string().uuid(), square_id: z.string().uuid().nullable(), destination: z.string().max(200), valid_from: date, valid_until: date.nullable(), commercial: commercialSchema, calculation_rules: z.array(z.record(z.string().max(1000))), weight_bands: bandsSchema, regions: z.array(regionSchema).max(200).refine((list) => new Set(list.map((r) => r.square_id)).size === list.length, "A mesma praça aparece em mais de uma região.").default([]), configuration: z.object({ tda_list: z.array(tdaEntrySchema).max(MAX_FEE_LIST).optional(), tde_list: z.array(tdeEntrySchema).max(MAX_FEE_LIST).optional(), trt_list: z.array(trtEntrySchema).max(MAX_FEE_LIST).optional(), prazo_list: z.array(leadTimeEntrySchema).max(MAX_FEE_LIST).optional() }).catchall(z.union([z.string().max(1000), z.boolean(), z.number().nonnegative(), z.null()])), notes: z.string().max(2000), previous_version_id: z.string().uuid().nullable() }).refine((v) => !v.valid_until || v.valid_until >= v.valid_from, "O fim da vigência deve ser posterior ao início.");
export const mutationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("carrier"), value: carrierSchema }),
  z.object({ kind: z.literal("branch"), value: branchSchema }),
  z.object({ kind: z.literal("access"), value: accessSchema }),
  z.object({ kind: z.literal("version"), value: versionSchema }),
]);

export function errorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Confira os campos.";
  return error instanceof Error ? error.message : "Não foi possível concluir a operação.";
}
