import { cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AVALANCHE } from "config/chains";
import {
  selectChainId,
  selectMaxAutoCancelOrders,
  selectOrdersInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeConfig } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import type { OrderChangeConfig } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";

import { useSetOrdersAutoCancelByQueryParams } from "../useSetOrdersAutoCancelByQueryParams";

const state = vi.hoisted(() => ({
  config: undefined as OrderChangeConfig | undefined,
  send: vi.fn(),
  success: vi.fn(),
}));

const stopLoss = { key: "0xsl", orderType: OrderType.StopLossDecrease, autoCancel: false, isTwap: false };
const selected = new Map<unknown, unknown>([
  [selectChainId, AVALANCHE],
  [selectMaxAutoCancelOrders, 2n],
  [selectOrdersInfoData, { [stopLoss.key]: stopLoss }],
]);

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: unknown) => (selector === selectOrderChangeConfig ? state.config : selected.get(selector)),
}));
vi.mock("react-router-dom", () => ({ useHistory: () => ({ location: { search: "" }, replace: vi.fn() }) }));
vi.mock("context/PendingTxnsContext/PendingTxnsContext", () => ({
  usePendingTxns: () => ({ setPendingTxns: vi.fn() }),
}));
vi.mock("lib/useSearchParams", () => ({ default: () => ({ setOrdersAutoCancel: "1" }) }));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({ useIsWalletInitializing: () => false }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ signer: {}, account: "0x1" }) }));
vi.mock("lib/helperToast", () => ({ helperToast: { success: state.success, error: vi.fn() } }));
vi.mock("lib/metrics/emitMetricEvent", () => ({ emitMetricCounter: vi.fn() }));
vi.mock("sdk/utils/orders", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getOrderPositionKey: () => "position",
}));
vi.mock("../setAutoCancelOrdersTxn", () => ({ setAutoCancelOrdersTxn: state.send }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const config = (delay: bigint): OrderChangeConfig => ({
  delay,
  maxOraclePriceAge: 300n,
  pausedCancelOrderTypes: [],
  pausedUpdateOrderTypes: [],
});

it.each([
  ["not loaded", undefined, [], []],
  ["0", config(0n), [["0xsl"]], []],
  ["60s", config(60n), [], [["No orders eligible for conversion"]]],
])(
  "converts TP/SL from the link only through a router that takes them, delay %s TRD-362",
  (_, orderChangeConfig, sentKeys, toasts) => {
    state.config = orderChangeConfig;
    renderHookProbe(useSetOrdersAutoCancelByQueryParams, undefined);

    expect(
      state.send.mock.calls.map(([, , , orders]) => orders.map((order: { orderKey: string }) => order.orderKey))
    ).toEqual(sentKeys);
    expect(state.success.mock.calls).toEqual(toasts);
  }
);
