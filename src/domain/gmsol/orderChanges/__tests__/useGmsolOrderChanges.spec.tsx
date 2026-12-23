import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";

import type { GmsolOrderChangesSource, GmsolOrderChangeTxns } from "../types";
import { useGmsolOrderChanges } from "../useGmsolOrderChanges";

const sourceState = vi.hoisted(() => ({
  source: undefined as GmsolOrderChangesSource | undefined,
  txns: undefined as GmsolOrderChangeTxns | undefined,
}));

vi.mock("lib/helperToast", () => ({ helperToast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("../orderChangesSource", () => ({
  getGmsolOrderChangesSource: () => sourceState.source,
  getGmsolOrderChangeTxns: () => sourceState.txns,
}));

const LIMIT = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const MARKET = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const ORDERS = {
  [LIMIT]: { key: LIMIT, orderType: OrderType.LimitDecrease, updatedAtTime: 50n },
  [MARKET]: { key: MARKET, orderType: OrderType.MarketIncrease },
} as unknown as OrdersInfoData;
const CANCEL: PendingOrderChange = {
  orderKey: LIMIT,
  kind: PendingOrderChangeKind.Cancel,
  effectiveTime: 100n,
  sizeDeltaUsd: 0n,
  triggerPrice: 0n,
};

function makeSource(requestChangeDelay: bigint): GmsolOrderChangesSource {
  return {
    id: `test-${requestChangeDelay}`,
    fetchSettings: vi.fn().mockResolvedValue({ requestChangeDelay, oracleMaxAge: 3600n, requestExpiration: 1800n }),
    fetchPendingChanges: vi.fn().mockResolvedValue({ [LIMIT]: CANCEL }),
  };
}

function renderHook(owner: string | undefined, input: { orders: OrdersInfoData } = { orders: ORDERS }) {
  const result: { current?: ReturnType<typeof useGmsolOrderChanges>; rerender: () => void } = {
    rerender: () => undefined,
  };

  function Probe() {
    result.current = useGmsolOrderChanges({ owner, ordersInfoData: input.orders });

    return null;
  }

  const swrConfig = { provider: () => new Map(), dedupingInterval: 0 };
  const wrapper = ({ children }: PropsWithChildren) => <SWRConfig value={swrConfig}>{children}</SWRConfig>;

  const { rerender } = render(<Probe />, { wrapper });
  result.rerender = () => act(() => rerender(<Probe />));

  return result;
}

describe("useGmsolOrderChanges", () => {
  beforeEach(() => {
    sourceState.txns = { request: vi.fn(), finish: vi.fn() };
  });

  afterEach(() => {
    cleanup();
    sourceState.source = undefined;
  });

  it("reads the pending changes of the delayed orders only and maps the delay to the shared config", async () => {
    const source = makeSource(5n);
    sourceState.source = source;
    const result = renderHook("owner");

    await waitFor(() => expect(result.current?.orderChanges.config).toBeDefined());
    await waitFor(() => expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: CANCEL }));
    expect(result.current?.orderChanges.config).toMatchObject({ delay: 5n, maxOraclePriceAge: 3600n });
    expect(result.current?.orderChanges.showsFinishTime).toBe(true);
    expect(vi.mocked(source.fetchPendingChanges).mock.calls[0][0]).toEqual({
      owner: "owner",
      orders: [ORDERS[LIMIT] as OrderInfo],
    });
    // market orders show "Cancellable in" until updated_at + request_expiration
    expect(result.current?.oracleSettings).toEqual({ requestExpirationTime: 1800n });
  });

  it("stays as before while the delay is 0: no pending state and no market order cancel wait", async () => {
    const source = makeSource(0n);
    sourceState.source = source;
    const result = renderHook("owner");

    await waitFor(() => expect(result.current?.orderChanges.config?.delay).toBe(0n));
    expect(source.fetchPendingChanges).not.toHaveBeenCalled();
    expect(result.current?.orderChanges.pendingOrderChanges).toEqual({});
    expect(result.current?.oracleSettings).toBeUndefined();
  });

  it("keeps a delayed order disabled until its pending read resolves and unlocks it when the read fails", async () => {
    const source = makeSource(5n);
    let rejectRead: (error: Error) => void = () => undefined;
    vi.mocked(source.fetchPendingChanges).mockReturnValue(new Promise((_, reject) => (rejectRead = reject)));
    sourceState.source = source;
    const result = renderHook("owner");

    expect(result.current?.orderChanges.loadingOrderKeys).toEqual(new Set([LIMIT]));
    await waitFor(() => expect(source.fetchPendingChanges).toHaveBeenCalled());
    expect(result.current?.orderChanges.loadingOrderKeys).toEqual(new Set([LIMIT]));

    await act(async () => rejectRead(new Error("rpc")));
    await waitFor(() => expect(result.current?.orderChanges.loadingOrderKeys.size).toBe(0));
  });

  it("keeps a completed update shown until the order list shows the applied values", async () => {
    const update: PendingOrderChange = { ...CANCEL, kind: PendingOrderChangeKind.Update, effectiveTime: 100n };
    const source = makeSource(5n);
    vi.mocked(source.fetchPendingChanges)
      .mockResolvedValueOnce({ [LIMIT]: update })
      .mockResolvedValue({});
    sourceState.source = source;
    const input = { orders: ORDERS };
    const result = renderHook("owner", input);

    await waitFor(() => expect(result.current?.orderChanges.config).toBeDefined());
    await waitFor(() => expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: update }));
    expect(result.current?.orderChanges.loadingOrderKeys.size).toBe(0);

    // the order in the list still has updatedAtTime below the effective time
    await act(async () => void (await result.current?.orderChanges.mutatePendingOrderChanges()));
    expect(result.current?.orderChanges.completedOrderKeys).toEqual(new Set([LIMIT]));
    expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: update });

    // apply_order_update moves updated_at to the apply time
    input.orders = { ...ORDERS, [LIMIT]: { ...ORDERS[LIMIT], updatedAtTime: 100n } } as OrdersInfoData;
    result.rerender();
    expect(result.current?.orderChanges.completedOrderKeys.size).toBe(0);
    expect(result.current?.orderChanges.pendingOrderChanges).toEqual({});
  });

  it("keeps a completed cancel shown until the order leaves the list", async () => {
    const source = makeSource(5n);
    vi.mocked(source.fetchPendingChanges)
      .mockResolvedValueOnce({ [LIMIT]: CANCEL })
      .mockResolvedValue({});
    sourceState.source = source;
    const input = { orders: ORDERS };
    const result = renderHook("owner", input);

    await waitFor(() => expect(result.current?.orderChanges.config).toBeDefined());
    await waitFor(() => expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: CANCEL }));
    await act(async () => void (await result.current?.orderChanges.mutatePendingOrderChanges()));
    expect(result.current?.orderChanges.completedOrderKeys).toEqual(new Set([LIMIT]));

    input.orders = { [MARKET]: ORDERS[MARKET] } as OrdersInfoData;
    result.rerender();
    expect(result.current?.orderChanges.completedOrderKeys.size).toBe(0);
    expect(result.current?.orderChanges.pendingOrderChanges).toEqual({});
  });

  it("drops a pending change once the delay is set to 0 instead of keeping it as completed", async () => {
    sourceState.source = makeSource(5n);
    const result = renderHook("owner");

    await waitFor(() => expect(result.current?.orderChanges.config).toBeDefined());
    await waitFor(() => expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: CANCEL }));

    sourceState.source = makeSource(0n);
    result.rerender();
    await waitFor(() => expect(result.current?.orderChanges.config?.delay).toBe(0n));
    expect(result.current?.orderChanges.completedOrderKeys.size).toBe(0);
    expect(result.current?.orderChanges.pendingOrderChanges).toEqual({});
  });

  it("finishes a change only after the pending state is read again", async () => {
    const source = makeSource(5n);
    sourceState.source = source;
    const result = renderHook("owner");
    await waitFor(() => expect(result.current?.orderChanges.config).toBeDefined());
    await waitFor(() => expect(result.current?.orderChanges.pendingOrderChanges).toEqual({ [LIMIT]: CANCEL }));

    let resolveRead: (value: PendingOrderChangesData) => void = () => undefined;
    vi.mocked(source.fetchPendingChanges).mockReturnValue(new Promise((resolve) => (resolveRead = resolve)));
    let finished = false;
    let finishing: Promise<void> | undefined;
    act(() => {
      finishing = result.current!.orderChanges.finishOrderChanges!([CANCEL]).then(() => void (finished = true));
    });

    await waitFor(() => expect(source.fetchPendingChanges).toHaveBeenCalledTimes(2));
    expect(sourceState.txns!.finish).toHaveBeenCalledWith({ owner: "owner", change: CANCEL });
    expect(finished).toBe(false);

    await act(async () => {
      resolveRead({});
      await finishing;
    });
    expect(finished).toBe(true);
  });
});
