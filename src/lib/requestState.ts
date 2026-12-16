type RequestResult = { data: unknown; isLoading?: boolean; error?: unknown };

export function getRequestState(...requests: RequestResult[]) {
  const error = requests.find((request) => request.data === undefined && request.error !== undefined)?.error;

  return { error, isLoading: error === undefined && requests.some((request) => request.isLoading) };
}
