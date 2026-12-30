/**
 * @file fetch-all.ts
 * @description Lit une requête Supabase en entier, page par page.
 */

/** Plafond de lignes par réponse de Supabase (`max_rows`), appliqué sans erreur. */
const PAGE_SIZE = 1000;

/**
 * `fetchPage` doit imposer un ordre total (terminer par `id`) : sans lui, une
 * ligne peut manquer ou revenir deux fois d'une page à l'autre.
 */
export async function fetchAllRows<Row, Failure>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: Row[] | null; error: Failure | null }>,
): Promise<{ data: Row[]; error: Failure | null }> {
  const rows: Row[] = [];

  for (;;) {
    const { data, error } = await fetchPage(
      rows.length,
      rows.length + PAGE_SIZE - 1,
    );
    if (error) {
      return { data: [], error };
    }
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE_SIZE) {
      return { data: rows, error: null };
    }
  }
}
