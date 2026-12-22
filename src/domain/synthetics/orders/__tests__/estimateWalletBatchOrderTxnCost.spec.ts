import { decodeFunctionData, type Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM_SEPOLIA } from "config/chains";
import { getContract } from "config/contracts";
import { estimateWalletTransactionGasLimit } from "lib/transactions/sendWalletTransaction";
import { abis } from "sdk/abis";
import type { OrderChangeConfig } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { estimateWalletBatchOrderTxnCost } from "../sendBatchOrderTxn";

vi.mock("lib/transactions/sendWalletTransaction", () => ({
  estimateWalletTransactionGasLimit: vi.fn(async () => 100_000n),
  sendWalletTransaction: vi.fn(),
}));
vi.mock("lib/gas/gasPrice", () => ({ getGasPrice: async () => ({ gasPrice: 2n }) }));
vi.mock("lib/rpc", () => ({ getProvider: () => ({}) }));

const ACCOUNT = "0x0000000000000000000000000000000000000001";
const LIMIT_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
const MARKET_KEY = "0x0000000000000000000000000000000000000000000000000000000000000002";
const CONFIG: OrderChangeConfig = {
  delay: 300n,
  maxOraclePriceAge: 300n,
  pausedCancelOrderTypes: [],
  pausedUpdateOrderTypes: [],
};

// a delayed and a market order cancel: Classic sends them as two transactions
const BATCH: BatchOrderTxnParams = {
  createOrderParams: [],
  updateOrderParams: [],
  cancelOrderParams: [
    { orderKey: LIMIT_KEY, orderType: OrderType.LimitDecrease },
    { orderKey: MARKET_KEY, orderType: OrderType.MarketIncrease },
  ],
};

function estimate(orderChangeConfig: OrderChangeConfig) {
  return estimateWalletBatchOrderTxnCost({
    chainId: ARBITRUM_SEPOLIA,
    account: ACCOUNT,
    batchParams: BATCH,
    orderChangeConfig,
  });
}

// [router, cancelled order keys] per estimated transaction
function getEstimatedTxns() {
  return vi.mocked(estimateWalletTransactionGasLimit).mock.calls.map(([{ to, callData }]) => {
    const { args } = decodeFunctionData({ abi: abis.ExchangeRouter, data: callData as Hex });

    return [to, (args[0] as Hex[]).map((call) => decodeFunctionData({ abi: abis.ExchangeRouter, data: call }).args[0])];
  });
}

describe("estimateWalletBatchOrderTxnCost", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("estimates both transactions of a Classic batch with a delayed change, each on its router", async () => {
    expect(await estimate(CONFIG)).toEqual({ gasCost: 200_000n * 2n });
    expect(getEstimatedTxns()).toEqual([
      [getContract(ARBITRUM_SEPOLIA, "ExchangeRouter"), [MARKET_KEY]],
      [getContract(ARBITRUM_SEPOLIA, "OrderChangeRouter"), [LIMIT_KEY]],
    ]);
  });

  it("estimates one ExchangeRouter transaction while the delay is 0", async () => {
    expect(await estimate({ ...CONFIG, delay: 0n })).toEqual({ gasCost: 100_000n * 2n });
    expect(getEstimatedTxns()).toEqual([[getContract(ARBITRUM_SEPOLIA, "ExchangeRouter"), [LIMIT_KEY, MARKET_KEY]]]);
  });

  it("has no estimate when one of the transactions can't be estimated", async () => {
    vi.mocked(estimateWalletTransactionGasLimit)
      .mockResolvedValueOnce(100_000n)
      .mockRejectedValueOnce(new Error("reverted"));

    expect(await estimate(CONFIG)).toBeUndefined();
  });
});
