import type { IHttp } from "sdk/utils/http/types";

export async function queryGmsolIndexer<T>(
  api: Pick<IHttp, "postJson">,
  body: { query: string; variables?: Record<string, unknown> }
): Promise<T> {
  const result = await api.postJson<{ data?: T; errors?: { message: string }[] }>("", body);
  if (result.errors?.length || !result.data) {
    throw new Error(result.errors?.map(({ message }) => message).join("; ") || "Missing Solana indexer data");
  }
  return result.data;
}
