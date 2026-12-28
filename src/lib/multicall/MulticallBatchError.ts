export const MULTICALL_ERROR_RETRY_DELAY = 60_000;

export class MulticallBatchError extends Error {
  name = "MulticallBatchError";

  constructor(readonly cause?: unknown) {
    super("Multicall failed");
  }
}
