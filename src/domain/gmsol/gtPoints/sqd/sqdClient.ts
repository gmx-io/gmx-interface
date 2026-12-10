import { createAnySignal } from "lib/abortSignalHelpers";

const SQD_REQUEST_TIMEOUT_MS = 15_000;

type GraphQlErrorItem = {
  message?: string;
};

type GraphQlEnvelope<T> = {
  data?: T;
  errors?: GraphQlErrorItem[];
};

export async function postSqdGraphql<T>({
  endpoint,
  query,
  variables,
  signal,
}: {
  endpoint: string;
  query: string;
  variables?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(SQD_REQUEST_TIMEOUT_MS);
  const abortSignal = signal ? createAnySignal([signal, timeoutSignal]) : timeoutSignal;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(variables ? { query, variables } : { query }),
    signal: abortSignal,
  });

  if (!response.ok) {
    throw new Error(`SQD GraphQL HTTP ${response.status}`);
  }

  const json = (await response.json()) as GraphQlEnvelope<T>;
  if (json.errors && json.errors.length > 0) {
    throw new Error(json.errors.map((err) => err.message ?? "Unknown GraphQL error").join("; "));
  }
  if (!json.data) {
    throw new Error("SQD GraphQL returned empty data");
  }
  return json.data;
}
