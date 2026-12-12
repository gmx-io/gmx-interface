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

async function loadWrappedFixture() {
  // a lazy chunk: the fixture stays out of the main bundle and is fetched only when the debug toggle is on
  const fixture = await import("./__tests__/wrappedSample.json");

  return parseWrappedDocument(fixture.default);
}

/**
 * The wallet's Wrapped from the stats app. `isSample` reads the made-up wallet of /v1/wrapped/sample instead, and
 * `isFixture` the local test document that shows every card, with no request to the stats app.
 * A 404 (no build finished yet), a bad address or a document of another shape is an error.
 */
export function useWrappedDocument({
  address,
  isSample,
  isFixture,
}: {
  address: string | undefined;
  isSample: boolean;
  isFixture: boolean;
}) {
  const apiUrl = getStatsPageApiUrl();
  const path = isSample ? "/v1/wrapped/sample" : address ? `/v1/wrapped/${address}` : undefined;

  const { data, error, isValidating, mutate } = useSWR<WrappedDocument>(
    isFixture ? ["wrappedDocument", "fixture"] : path ? ["wrappedDocument", apiUrl, path] : null,
    async () =>
      isFixture ? loadWrappedFixture() : parseWrappedDocument(await new HttpClient(apiUrl).fetchJson<unknown>(path!)),
    WRAPPED_SWR_OPTIONS
  );

  return {
    document: data,
    error: error as Error | undefined,
    isLoading: !data && !error && (isFixture || Boolean(path)),
    isValidating,
    mutate,
  };
}
