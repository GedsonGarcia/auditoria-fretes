import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  cteImportStatus,
  CTE_RETENTION_MONTHS,
  type CteImportStatus,
} from "@/lib/cte-source.functions";
import { errorMessage } from "@/lib/audit-schemas";

/** Situação da base de CT-es importados por XML: quantos estão guardados e a última importação. */
export function CteImportStatusPanel() {
  const fetchStatus = useServerFn(cteImportStatus);
  const [status, setStatus] = useState<CteImportStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetchStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch((e: unknown) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [fetchStatus]);

  const tag = error ? "red" : !status ? "gray" : status.total ? "green" : "amber";
  const label = error
    ? "Sem acesso"
    : !status
      ? "Verificando"
      : status.total
        ? `${status.total.toLocaleString("pt-BR")} CT-e(s)`
        : "Nenhum CT-e importado";
  return (
    <div className="parameter-lines">
      <div>
        <b>CT-es importados por XML</b>
        <span>
          {error ||
            (status?.lastImportedAt
              ? `Última importação em ${new Date(status.lastImportedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Guardados por ${CTE_RETENTION_MONTHS} meses a partir da emissão.`
              : `Importe os XMLs autorizados na tela de CT-es. Guardados por ${CTE_RETENTION_MONTHS} meses a partir da emissão.`)}
        </span>
        <span className={`tag ${tag}`}>{label}</span>
      </div>
    </div>
  );
}
