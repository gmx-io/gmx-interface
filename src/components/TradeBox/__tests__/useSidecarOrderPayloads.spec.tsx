import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { USD_DECIMALS } from "config/factors";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { PositionOrderInfo } from "domain/synthetics/orders";
import type { SidecarSlTpOrderEntryValid } from "domain/synthetics/sidecarOrders/types";
import { MAX_PERCENTAGE } from "domain/synthetics/sidecarOrders/utils";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { expandDecimals } from "lib/numbers";
import { ARBITRUM } from "sdk/configs/chains";
import { bigMath } from "sdk/utils/bigmath";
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

// what useSidecarOrders holds after a price edit: sizes are capped by the increased position
function getPriceEditedStop(orderSizeUsd: bigint, positionSizeUsd: bigint) {
  const sizeUsd = bigMath.min(orderSizeUsd, positionSizeUsd);

  return {
    txnType: "update",
    order: { key: "0xsl", orderType: OrderType.StopLossDecrease, sizeDeltaUsd: orderSizeUsd } as PositionOrderInfo,
    sizeUsd: { value: sizeUsd },
    percentage: { value: (sizeUsd * MAX_PERCENTAGE) / positionSizeUsd },
    decreaseAmounts: { sizeDeltaUsd: sizeUsd, triggerPrice: usd(2750), acceptablePrice: usd(2700) },
  } as SidecarSlTpOrderEntryValid;
}

afterEach(cleanup);

it.each([
  { name: "full close", orderSizeUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD, positionSizeUsd: usd(3500) },
  { name: "fixed size below the increased position", orderSizeUsd: usd(2000), positionSizeUsd: usd(3500) },
  { name: "fixed size above the increased position", orderSizeUsd: usd(2500), positionSizeUsd: usd(2300) },
])("signs a $name unchanged when only the stop price is edited TRD-306", ({ orderSizeUsd, positionSizeUsd }) => {
  updateSltpEntries.splice(0, updateSltpEntries.length, getPriceEditedStop(orderSizeUsd, positionSizeUsd));

  render(
    <StateCtx.Provider value={state}>
      <Harness />
    </StateCtx.Provider>
  );

  expect(payloads?.updatePayloads.map((update) => update.updatePayload.sizeDeltaUsd)).toEqual([orderSizeUsd]);
});
