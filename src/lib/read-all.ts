/** Tamanho da página: o banco (PostgREST) devolve no máximo 1.000 linhas por consulta. */
export const READ_PAGE = 1000;

type Page<T> = { data: T[] | null; error: unknown };

/**
 * Lê todas as linhas de uma consulta em páginas de 1.000. A consulta deve ter ordem
 * total (desempate pelo id) para nenhuma linha pular ou repetir entre páginas.
 */
export async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<Page<T>>,
  limit = 200_000,
): Promise<Page<T>> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE) {
    // Acima do limite, falha em vez de devolver a lista cortada sem avisar.
    if (from >= limit) return { data: null, error: { code: "too_many_rows", limit } };
    const result = await page(from, from + READ_PAGE - 1);
    if (result.error) return { data: null, error: result.error };
    const data = result.data ?? [];
    rows.push(...data);
    if (data.length < READ_PAGE) return { data: rows, error: null };
  }
}
