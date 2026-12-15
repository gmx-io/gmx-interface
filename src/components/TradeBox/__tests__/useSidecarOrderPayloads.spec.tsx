import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { USD_DECIMALS } from "config/factors";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { PositionOrderInfo } from "domain/synthetics/orders";
import type { SidecarSlTpOrderEntryValid } from "domain/synthetics/sidecarOrders/types";
import { MAX_PERCENTAGE } from "domain/synthetics/sidecarOrders/utils";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { expandDecimals } from "lib/numbers";
import { ARBITRUM } from "sdk/configs/chains";
import { OrderType } from "sdk/utils/orders/types";

const { updateSltpEntries } = vi.hoisted(() => ({ updateSltpEntries: [] as unknown[] }));

vi.mock("domain/synthetics/trade/useMaxAutoCancelOrdersState", () => ({
  useMaxAutoCancelOrdersState: () => ({ autoCancelOrdersLimit: 2 }),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM }) }));
vi.mock("../hooks/useRequiredActions", () => ({
  useRequiredActions: () => ({ cancelSltpEntries: [], createSltpEntries: [], updateSltpEntries }),
}));
vi.mock("../hooks/useTPSLSummaryExecutionFee", () => ({
  useTPSLSummaryExecutionFee: () => ({
    getExecutionFeeAmountForEntry: () => 0n,
    getOrderExecutionFee: () => undefined,
  }),
}));

import { useSidecarOrderPayloads } from "../hooks/useSidecarOrderPayloads";

const usd = (value: number) => expandDecimals(value, USD_DECIMALS);
const state = createMockSyntheticsState({
  account: "0x1111111111111111111111111111111111111111",
  marketInfo: createMockMarketInfo(),
});

let payloads: ReturnType<typeof useSidecarOrderPayloads>;

function Harness() {
  payloads = useSidecarOrderPayloads();
  return null;
}

afterEach(cleanup);

it("signs the stored $2500 stop when the preview is capped at $2300 TRD-306", () => {
  updateSltpEntries.splice(0, updateSltpEntries.length, {
    txnType: "update",
    order: { key: "0xsl", orderType: OrderType.StopLossDecrease, sizeDeltaUsd: usd(2500) } as PositionOrderInfo,
    sizeUsd: { value: usd(2300) },
    percentage: { value: MAX_PERCENTAGE },
    decreaseAmounts: { sizeDeltaUsd: usd(2300), triggerPrice: usd(2750), acceptablePrice: usd(2700) },
  } as SidecarSlTpOrderEntryValid);

  render(
    <StateCtx.Provider value={state}>
      <Harness />
    </StateCtx.Provider>
  );

  expect(payloads?.updatePayloads.map((update) => update.updatePayload.sizeDeltaUsd)).toEqual([usd(2500)]);
});
