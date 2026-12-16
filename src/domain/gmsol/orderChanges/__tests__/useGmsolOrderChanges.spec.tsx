import { cleanup, render, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";

import type { GmsolOrderChangesSource, GmsolOrderChangeTxns } from "../types";
import { useGmsolOrderChanges } from "../useGmsolOrderChanges";

const sourceState = vi.hoisted(() => ({
  source: undefined as GmsolOrderChangesSource | undefined,
  txns: undefined as GmsolOrderChangeTxns | undefined,
}));

vi.mock("../orderChangesSource", () => ({
  getGmsolOrderChangesSource: () => sourceState.source,
  getGmsolOrderChangeTxns: () => sourceState.txns,
}));

const LIMIT = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const MARKET = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const ORDERS = {
  [LIMIT]: { key: LIMIT, orderType: OrderType.LimitDecrease },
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

function renderHook(owner: string | undefined) {
  const result: { current?: ReturnType<typeof useGmsolOrderChanges> } = {};

  function Probe() {
    result.current = useGmsolOrderChanges({ owner, ordersInfoData: ORDERS });

    return null;
  }

  const swrConfig = { provider: () => new Map(), dedupingInterval: 0 };
  const wrapper = ({ children }: PropsWithChildren) => <SWRConfig value={swrConfig}>{children}</SWRConfig>;

  render(<Probe />, { wrapper });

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
});
