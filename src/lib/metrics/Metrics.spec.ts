import { afterEach, describe, expect, it, vi } from "vitest";

import type { OracleFetcher } from "lib/oracleKeeperFetcher/types";

import { metrics } from "./Metrics";

vi.mock("lib/sleep", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/sleep")>()),
  sleep: () => new Promise<void>(() => undefined),
}));

describe("Metrics batch sending", () => {
  afterEach(() => {
    metrics.fetcher = undefined;
    metrics.queue = [];
    metrics.isProcessing = false;
    metrics.initGlobalPropsRetries = 3;
  });

  it.each([JSON.stringify({ message: "invalid item" }), "<html><body>400 Bad Request</body></html>"])(
    "drops a batch rejected with 400 and reports it instead of re-sending it forever PRO-4393: %s",
    async (body) => {
      metrics.fetcher = {
        fetchPostBatchReport: async () => new Response(body, { status: 400 }),
      } as unknown as OracleFetcher;
      metrics.initGlobalPropsRetries = 0;
      metrics.pushCounter<{ event: "test.counter" }>("test.counter");

      metrics._processQueue();

      await vi.waitFor(() =>
        expect(metrics.queue).toEqual([
          expect.objectContaining({
            type: "event",
            payload: expect.objectContaining({
              event: "error",
              customFields: expect.objectContaining({ errorSource: "Metrics" }),
            }),
          }),
        ])
      );
    }
  );

  it("sends a full batch once and leaves only the rest queued TRD-254", async () => {
    const batches: unknown[][] = [];
    metrics.fetcher = {
      fetchPostBatchReport: async ({ items }: { items: unknown[] }) => {
        batches.push(items);
        return new Response(null, { status: 200 });
      },
    } as unknown as OracleFetcher;
    metrics.initGlobalPropsRetries = 0;
    for (let index = 0; index < 150; index++) {
      metrics.pushCounter<{ event: "test.counter"; data: { index: number } }>("test.counter", { index });
    }
    const queued = [...metrics.queue];

    metrics._processQueue();
    await vi.waitFor(() => expect(batches).toHaveLength(1));

    expect(batches[0]).toHaveLength(100);
    expect(batches[0]).toEqual(queued.slice(0, 100));
    expect(metrics.queue).toEqual(queued.slice(100));

    metrics._processQueue();
    await vi.waitFor(() => expect(batches).toHaveLength(2));

    expect(batches[1]).toEqual(queued.slice(100));
    expect(batches[1].some((item) => batches[0].includes(item))).toBe(false);
    expect(metrics.queue).toEqual([]);
  });
});
