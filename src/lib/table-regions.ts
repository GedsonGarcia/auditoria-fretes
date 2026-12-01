import { COMMERCIAL_FIELDS, type CommercialValues, type WeightBand } from "./freight-rules";
import { versionToForm, type VersionLike } from "./table-versions";

/**
 * Valores por região de uma mesma tabela de frete: cada região é uma praça da transportadora
 * com seus próprios componentes comerciais e faixas de peso. Os valores da tabela em si
 * ("Padrão") valem para as localidades que não estão em nenhuma região.
 */
export type RegionForm = { squareId: string; values: CommercialValues; bands: WeightBand[] };

export type CommercialRecord = Record<
  string,
  { value: number | null; state: "provided" | "missing" | "not_applicable" }
>;

/** Converte os valores do formulário para o formato gravado em `commercial`. */
export function commercialToRecord(values: CommercialValues): CommercialRecord {
  return Object.fromEntries(
    COMMERCIAL_FIELDS.map((name) => {
      const item = values[name];
      const raw = item?.value.trim() ?? "";
      const value = raw === "" ? NaN : Number(raw.replace(",", "."));
      const state = item?.na ? "not_applicable" : Number.isFinite(value) ? "provided" : "missing";
      return [name, { value: state === "provided" ? value : null, state }];
    }),
  );
}

/** Faixas preenchidas, no formato gravado em `weight_bands`. */
export function bandsToRecord(bands: WeightBand[]) {
  return bands
    .filter((b) => b.weight || b.value)
    .map((b) => ({
      weight: b.weight ? Number(b.weight) : NaN,
      value: b.value ? Number(b.value) : NaN,
    }));
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Regiões gravadas na versão (coluna `regions`), prontas para o formulário. */
export function regionsFromVersion(version: VersionLike & { regions?: unknown }): RegionForm[] {
  if (!Array.isArray(version.regions)) return [];
  return version.regions.filter(isObject).flatMap((r) => {
    const squareId = typeof r["square_id"] === "string" ? r["square_id"] : "";
    if (!squareId) return [];
    const form = versionToForm({
      ...version,
      commercial: (r["commercial"] ?? {}) as VersionLike["commercial"],
      weight_bands: (r["weight_bands"] ?? []) as VersionLike["weight_bands"],
    });
    return [{ squareId, values: form.values, bands: form.bands }];
  });
}

/** Regiões do formulário no formato gravado em `regions`. */
export function regionsToRecord(regions: RegionForm[]) {
  return regions.map((r) => ({
    square_id: r.squareId,
    commercial: commercialToRecord(r.values),
    weight_bands: bandsToRecord(r.bands),
  }));
}

/**
 * Assinatura dos valores de uma aba (componentes + faixas), para saber se mudaram desde o
 * último "Salvar valores da praça". Usa o formato gravado, então campo vazio = não informado.
 */
export const slotKey = (slot: { values: CommercialValues; bands: WeightBand[] }) =>
  JSON.stringify([commercialToRecord(slot.values), bandsToRecord(slot.bands)]);

/** Há algum valor comercial preenchido? (tabela só com regiões deixa o "Padrão" vazio) */
export const hasProvidedValues = (values: CommercialValues) =>
  Object.values(values).some((v) => !v.na && v.value.trim() !== "");

type StoredVersion = {
  commercial: unknown;
  regions?: unknown;
  valid_from: string;
  valid_until: string | null;
};
export type TableStatus = { label: string; tone: "green" | "amber" | "red" | "gray" };

const missingFields = (commercial: unknown) =>
  isObject(commercial)
    ? Object.entries(commercial)
        .filter(([, item]) => isObject(item) && item["state"] === "missing")
        .map(([name]) => name)
    : [];
const providedCount = (commercial: unknown) =>
  isObject(commercial)
    ? Object.values(commercial).filter((item) => isObject(item) && item["state"] === "provided")
        .length
    : 0;
const dateBr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Situação da tabela calculada a partir do que está cadastrado (o campo `status` gravado é
 * fixo e não indica pendência): componentes sem valor, vigência futura, vencida ou vigente.
 * Os valores padrão podem ficar em branco quando a tabela só atende as praças com valores próprios.
 */
export function tableStatus(
  version: StoredVersion,
  today: string,
  squareName: (id: string) => string = () => "praça",
): TableStatus {
  const regions = Array.isArray(version.regions) ? version.regions.filter(isObject) : [];
  const gaps: string[] = [];
  const baseMissing = missingFields(version.commercial);
  if (baseMissing.length && (!regions.length || providedCount(version.commercial) > 0))
    gaps.push(`${baseMissing.join(", ")}${regions.length ? " (padrão)" : ""}`);
  for (const region of regions) {
    const missing = missingFields(region["commercial"]);
    if (missing.length)
      gaps.push(`${missing.join(", ")} (${squareName(String(region["square_id"] ?? ""))})`);
  }
  if (gaps.length) return { label: `Faltam valores: ${gaps.join("; ")}`, tone: "red" };
  if (today < version.valid_from)
    return { label: `Vigente a partir de ${dateBr(version.valid_from)}`, tone: "gray" };
  if (version.valid_until && version.valid_until < today)
    return { label: `Vencida em ${dateBr(version.valid_until)}`, tone: "amber" };
  return { label: "Vigente", tone: "green" };
}
