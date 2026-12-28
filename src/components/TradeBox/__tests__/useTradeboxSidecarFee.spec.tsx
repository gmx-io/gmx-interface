import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { selectOrderChangeApplyFee } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { OrderType } from "sdk/utils/orders/types";

import { useTradeboxSidecarFee } from "../hooks/useTradeboxSidecarFee";

const state = vi.hoisted(() => ({ applyFee: undefined as bigint | undefined }));

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 43114, networkId: 43114 }) }));
vi.mock("config/features", () => ({ getNetworkFeatures: () => ({ networkFeeEstimate: true }) }));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({ useTokensData: () => ({}) }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: (selector: unknown) => (selector === selectOrderChangeApplyFee ? state.applyFee : 1n),
}));
vi.mock("domain/synthetics/fees", () => ({
  estimateExecuteDecreaseOrderGasLimit: () => 10n,
  estimateOrderOraclePriceCount: () => 0n,
}));
vi.mock("sdk/utils/fees/executionFee", () => ({
  getExecutionFee: () => ({ feeTokenAmount: 100n, gasLimit: 10n }),
}));

const update = { order: { orderType: OrderType.StopLossDecrease, executionFee: 100n } } as SidecarOrderEntry;
const create = { order: null } as SidecarOrderEntry;

afterEach(cleanup);

describe("useTradeboxSidecarFee", () => {
  it("tops up a delayed TP/SL edit by the apply fee, not a new order TRD-362", () => {
    state.applyFee = 30n;
    const getFee = renderHookProbe(useTradeboxSidecarFee, undefined).result.current;

    expect(getFee(update)?.amount).toBe(30n);
    expect(getFee(create)?.amount).toBe(100n);

    state.applyFee = undefined;
    expect(renderHookProbe(useTradeboxSidecarFee, undefined).result.current(update)?.amount).toBe(0n);
  });
});
