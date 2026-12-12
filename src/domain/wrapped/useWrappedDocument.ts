import useSWR from "swr";

import { getStatsPageApiUrl } from "config/api";
import { HttpClient } from "sdk/utils/http/http";

import type { WrappedDocument } from "./types";

// A document changes at most once a day and the story is read once: no polling, focus or retry refetches
const WRAPPED_SWR_OPTIONS = {
  refreshInterval: 0,
  revalidateOnFocus: false,
  revalidateIfStale: false,
  shouldRetryOnError: false,
};

function parseWrappedDocument(json: unknown): WrappedDocument {
  const document = json as Partial<WrappedDocument> | null;

  if (
    !document ||
    typeof document.isTrader !== "boolean" ||
    typeof document.dataThrough !== "string" ||
    (document.isTrader && (typeof document.cards !== "object" || document.cards === null))
  ) {
    throw new Error("Unexpected Wrapped document");
  }

  return document as WrappedDocument;
}

/**
 * The wallet's Wrapped from the stats app. `isSample` reads the made-up wallet of /v1/wrapped/sample instead.
 * A 404 (no build finished yet), a bad address or a document of another shape is an error.
 */
export function useWrappedDocument({ address, isSample }: { address: string | undefined; isSample: boolean }) {
  const apiUrl = getStatsPageApiUrl();
  const path = isSample ? "/v1/wrapped/sample" : address ? `/v1/wrapped/${address}` : undefined;

  const { data, error, isValidating, mutate } = useSWR<WrappedDocument>(
    path ? ["wrappedDocument", apiUrl, path] : null,
    async () => parseWrappedDocument(await new HttpClient(apiUrl).fetchJson<unknown>(path!)),
    WRAPPED_SWR_OPTIONS
  );

  return {
    document: data,
    error: error as Error | undefined,
    isLoading: !data && !error && Boolean(path),
    isValidating,
    mutate,
  };
}
