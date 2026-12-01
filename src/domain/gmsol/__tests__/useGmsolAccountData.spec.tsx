import { act, cleanup, render, waitFor } from "@testing-library/react";
import { mutate } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getUiApiCacheKey } from "config/api";
import { SOLANA_NETWORK_ID } from "config/chains";
import { GmxSdkProvider, useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { HttpError } from "sdk/utils/http/http";

import {
  getGmsolAccountDataKey,
  refreshGmsolAccountDataAfterTransaction,
  useGmsolOrders,
  useGmsolPositions,
} from "../useGmsolAccountData";

const source = vi.hoisted(() => ({
  wait: undefined as Promise<void> | undefined,
  slot: 1,
  orders: [{ key: "order-before" }],
  positions: [{ key: "position-before" }],
  error: undefined as Error | undefined,
  requests: [] as { kind: string; minContextSlot: number | undefined }[],
}));

vi.mock("sdk/clients/v2", () => ({
  GmxApiSdk: class {
    constructor() {
      return {
        fetchOrders: async ({
          minContextSlot,
          onResponse,
        }: {
          minContextSlot?: number;
          onResponse: (metadata: { slot: number }) => void;
        }) => {
          await source.wait;
          source.requests.push({ kind: "orders", minContextSlot });
          if (source.error) throw source.error;
          onResponse({ slot: source.slot });
          return source.orders;
        },
        fetchPositionsInfo: async ({
          minContextSlot,
          onResponse,
        }: {
          minContextSlot?: number;
          onResponse: (metadata: { slot: number }) => void;
        }) => {
          await source.wait;
          source.requests.push({ kind: "positions", minContextSlot });
          if (source.error) throw source.error;
          onResponse({ slot: source.slot });
          return source.positions;
        },
      };
    }
  },
}));

let ownerIndex = 0;

beforeEach(() => {
  source.wait = undefined;
  source.slot = 1;
  source.orders = [{ key: "order-before" }];
  source.positions = [{ key: "position-before" }];
  source.error = undefined;
  source.requests = [];
});
afterEach(cleanup);

async function mountAccount() {
  const owner = `account-refresh-owner-${++ownerIndex}`;
  const result = {
    current: undefined as unknown as {
      sdk: NonNullable<ReturnType<typeof useGmxSdk>>;
      orders: ReturnType<typeof useGmsolOrders>;
      positions: ReturnType<typeof useGmsolPositions>;
    },
  };
  function Probe() {
    result.current = {
      sdk: useGmxSdk(SOLANA_NETWORK_ID)!,
      orders: useGmsolOrders(owner),
      positions: useGmsolPositions(owner),
    };
    return null;
  }
  render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  await waitFor(() => {
    expect(result.current.orders.data).toEqual(source.orders);
    expect(result.current.positions.data).toEqual(source.positions);
  });
  return { owner, result };
}

describe("confirmed transaction account refresh", () => {
  const indexBehind = [
    new HttpError(503, "not reached", { code: "SLOT_NOT_REACHED" }),
    new HttpError(429, "busy", { code: "BUSY" }),
  ];
  const failures = [
    undefined,
    new Error("Snapshot service unavailable"),
    new HttpError(503, "stale", { code: "BACKEND_UNAVAILABLE" }),
    ...indexBehind,
  ];
  it.each(failures)(
    "keeps cached data without a failure warning while syncing, but reports actual failures TRD-72: row %#",
    async (failure) => {
      const expectedError = indexBehind.includes(failure as HttpError) ? undefined : failure;
      const { owner, result } = await mountAccount();
      let release!: () => void;
      source.wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      source.error = failure;
      source.slot = 2;
      let refresh!: Promise<unknown>;
      act(() => {
        refresh = refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 2 }).catch(
          (error) => error
        );
      });
      for (const account of [result.current.orders, result.current.positions]) {
        expect(account.isSyncing).toBe(true);
        expect(account.error).toBeUndefined();
        expect(account.data).toBeDefined();
      }
      await act(async () => {
        release();
        await refresh;
      });
      for (const account of [result.current.orders, result.current.positions]) {
        expect(account.isSyncing).toBe(Boolean(failure));
        expect(account.error).toBe(expectedError);
        expect(account.data).toBeDefined();
      }
      const outcome = await refresh;
      expect(outcome instanceof Error ? outcome : undefined).toBe(expectedError);
    }
  );

  it("keeps the highest confirmation floor through failed refreshes until polling catches up FESOL-56", async () => {
    const { owner, result } = await mountAccount();
    source.error = new Error("Snapshot service unavailable");
    await act(async () => {
      await expect(
        refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 3 })
      ).rejects.toThrow("unavailable");
      await expect(
        refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 2 })
      ).rejects.toThrow("unavailable");
    });
    expect(result.current.orders.error).toBeDefined();
    expect(result.current.positions.error).toBeDefined();

    const poll = () =>
      Promise.all(
        (["gmsolOrders", "gmsolPositions"] as const).map((request) =>
          mutate(getGmsolAccountDataKey({ request, apiCacheKey: getUiApiCacheKey(SOLANA_NETWORK_ID), owner }))
        )
      );
    source.error = undefined;
    source.slot = 2;
    source.orders = [{ key: "pre-confirmation-order" }];
    source.positions = [{ key: "pre-confirmation-position" }];
    source.requests = [];
    await act(async () => {
      await poll();
    });
    expect(result.current.orders.data).toEqual([{ key: "order-before" }]);
    expect(result.current.positions.data).toEqual([{ key: "position-before" }]);
    expect(source.requests.every(({ minContextSlot }) => minContextSlot === 3)).toBe(true);

    source.slot = 3;
    source.orders = [{ key: "confirmed-order" }];
    source.positions = [{ key: "confirmed-position" }];
    await act(async () => {
      await poll();
    });
    expect(result.current.orders.data).toEqual(source.orders);
    expect(result.current.positions.data).toEqual(source.positions);
    expect(result.current.orders.error).toBeUndefined();
    expect(result.current.positions.error).toBeUndefined();
  });

  it("revalidates when a poll the confirmation refresh overlapped accepts a newer slot TRD-72", async () => {
    const { owner, result } = await mountAccount();
    let answerPoll!: () => void;
    source.wait = new Promise<void>((resolve) => {
      answerPoll = resolve;
    });
    source.requests = [];
    let poll!: Promise<unknown>;
    act(() => {
      poll = result.current.positions.refetch();
    });
    source.wait = undefined;
    source.slot = 2;
    source.positions = [{ key: "position-refreshed" }];
    await act(async () => {
      await refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 2 });
    });
    expect(result.current.positions.data).toEqual([{ key: "position-refreshed" }]);

    source.slot = 3;
    source.positions = [{ key: "position-polled" }];
    await act(async () => {
      answerPoll();
      await poll;
    });
    await waitFor(() => expect(result.current.positions.data).toEqual([{ key: "position-polled" }]));
    // The refresh's read, the overlapped poll answering after it, then the revalidation at the poll's slot.
    expect(
      source.requests.filter(({ kind }) => kind === "positions").map(({ minContextSlot }) => minContextSlot)
    ).toEqual([2, 1, 3]);
  });

  it("immediately exposes the confirmed orders and positions through the real freshness hooks", async () => {
    const { owner, result } = await mountAccount();
    source.slot = 2;
    source.orders = [{ key: "order-after" }];
    source.positions = [{ key: "position-after" }];
    source.requests = [];

    await act(async () => {
      await refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 2 });
    });

    expect(result.current.orders.data).toEqual(source.orders);
    expect(result.current.positions.data).toEqual(source.positions);
    for (const account of [result.current.orders, result.current.positions]) {
      expect(account.isLoading).toBe(false);
      expect(account.error).toBeUndefined();
    }
    expect(source.requests).toEqual([
      { kind: "positions", minContextSlot: 2 },
      { kind: "orders", minContextSlot: 2 },
    ]);
  });

  it("preserves the accepted snapshot when a later refresh returns an older slot", async () => {
    const { owner, result } = await mountAccount();
    source.slot = 3;
    source.orders = [{ key: "confirmed-order" }];
    source.positions = [{ key: "confirmed-position" }];
    await act(async () => {
      await refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 3 });
    });
    source.slot = 2;
    source.orders = [{ key: "stale-order" }];
    source.positions = [{ key: "stale-position" }];

    await act(async () => {
      await expect(
        refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 3 })
      ).rejects.toThrow("older than the requested context slot");
    });

    expect(result.current.orders.data).toEqual([{ key: "confirmed-order" }]);
    expect(result.current.positions.data).toEqual([{ key: "confirmed-position" }]);
  });

  it("retains the last good account data and reports a failed refresh to the caller", async () => {
    const { owner, result } = await mountAccount();
    source.error = new Error("Snapshot service unavailable");

    await act(async () => {
      await expect(
        refreshGmsolAccountDataAfterTransaction({ sdk: result.current.sdk, owner, slot: 2 })
      ).rejects.toThrow("Snapshot service unavailable");
    });

    expect(result.current.orders.data).toEqual([{ key: "order-before" }]);
    expect(result.current.positions.data).toEqual([{ key: "position-before" }]);
    expect(result.current.orders.isLoading).toBe(false);
    expect(result.current.positions.isLoading).toBe(false);
  });
});
