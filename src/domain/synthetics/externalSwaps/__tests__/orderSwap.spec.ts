import { encodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";

import { ARBITRUM } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol } from "sdk/configs/tokens";
import { OrderType } from "sdk/utils/orders/types";
import { buildSwapOrderPayload } from "sdk/utils/orderTransactions";
import { ExternalSwapAggregator, type ExternalSwapQuote } from "sdk/utils/trade/types";

import { assertExternalOrderSwaps, getExternalOrderSwapMinimum } from "../orderSwap";

const handler = getContract(ARBITRUM, "ExternalHandler");
const router = getContract(ARBITRUM, "KyberSwapRouter");
const usdc = getTokenBySymbol(ARBITRUM, "USDC").address;
const weth = getTokenBySymbol(ARBITRUM, "WETH").address;
const abi = parseAbi([
  "struct Description { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "function swapSimpleMode(address caller, Description desc, bytes executorData, bytes clientData)",
]);

function quoteForOrder({
  minimum = 990n,
  recipient = handler,
}: { minimum?: bigint; recipient?: string } = {}): ExternalSwapQuote {
  return {
    aggregator: ExternalSwapAggregator.KyberSwap,
    receiver: handler,
    inTokenAddress: usdc,
    outTokenAddress: weth,
    amountIn: 100n,
    amountOut: 1000n,
    slippage: 100,
    priceIn: 1n,
    priceOut: 1n,
    usdIn: 100n,
    usdOut: 100n,
    feesUsd: 0n,
    txnData: {
      to: router,
      data: encodeFunctionData({
        abi,
        functionName: "swapSimpleMode",
        args: [
          router,
          {
            srcToken: usdc,
            dstToken: weth,
            dstReceiver: recipient,
            srcReceivers: [],
            srcAmounts: [],
            feeReceivers: [],
            feeAmounts: [],
            amount: 100n,
            minReturnAmount: minimum,
            flags: 32n,
            permit: "0x",
          },
          "0x",
          "0x",
        ],
      }),
      value: 0n,
      estimatedGas: 0n,
      estimatedExecutionFee: 0n,
    },
  };
}

describe("getExternalOrderSwapMinimum", () => {
  it("accepts the encoded minimum for an ExternalHandler order quote", () => {
    expect(getExternalOrderSwapMinimum(ARBITRUM, quoteForOrder())).toBe(990n);
  });

  it("rejects a stale OrderVault destination or a weaker minimum", () => {
    const vault = getContract(ARBITRUM, "OrderVault");
    expect(getExternalOrderSwapMinimum(ARBITRUM, quoteForOrder({ recipient: vault }))).toBeUndefined();
    expect(getExternalOrderSwapMinimum(ARBITRUM, quoteForOrder({ minimum: 980n }))).toBeUndefined();
  });
});

describe("assertExternalOrderSwaps", () => {
  const account = "0x1234567890123456789012345678901234567890";
  const vault = getContract(ARBITRUM, "OrderVault");
  const multichainVault = getContract(ARBITRUM, "MultichainVault");

  function makeOrder(isGmxAccount = false) {
    const quote = quoteForOrder();
    return buildSwapOrderPayload({
      chainId: ARBITRUM,
      receiver: account,
      externalSwapRefundReceiver: isGmxAccount ? multichainVault : undefined,
      executionFeeAmount: 10n,
      executionGasLimit: 1n,
      payTokenAddress: usdc,
      payTokenAmount: quote.amountIn,
      receiveTokenAddress: weth,
      swapPath: [],
      externalSwapQuote: quote,
      minOutputAmount: quote.amountOut,
      externalSwapMinOutputAmount: 990n,
      orderType: OrderType.MarketSwap,
      triggerRatio: undefined,
      referralCode: undefined,
      uiFeeReceiver: undefined,
      allowedSlippage: 100,
      autoCancel: false,
      validFromTime: undefined,
    });
  }

  function validate(order = makeOrder(), isGmxAccount = false, feeSwapPath: string[] = []) {
    return assertExternalOrderSwaps({
      chainId: ARBITRUM,
      batch: { createOrderParams: [order], updateOrderParams: [], cancelOrderParams: [] },
      isGmxAccount,
      relayFee: { feeToken: weth, feeSwapPath },
    });
  }

  it.each([false, true])("accepts a valid batch from GMX Account=%s", (isGmxAccount) => {
    expect(() => validate(makeOrder(isGmxAccount), isGmxAccount)).not.toThrow();
  });

  it("rejects a changed minimum or the wrong fee ordering", () => {
    const order = makeOrder();
    order.orderPayload.numbers.minOutputAmount = 989n;
    expect(() => validate(order)).toThrow("Invalid external order swap amounts");

    const misordered = makeOrder();
    misordered.tokenTransfersParams!.sendExecutionFeeAfterExternalCalls = false;
    expect(() => validate(misordered)).toThrow("Invalid external order swap");
  });

  it("stops a fee swap in the output token", () => {
    expect(() => validate(makeOrder(), false, [account])).toThrow("Invalid external order swap amounts");
  });

  it.each([
    [false, account],
    [true, multichainVault],
  ] as const)("rejects an incorrect refund destination from GMX Account=%s", (isGmxAccount, wrongOutputDestination) => {
    const order = makeOrder(isGmxAccount);
    order.tokenTransfersParams!.externalCalls!.refundReceivers = [vault, wrongOutputDestination];
    expect(() => validate(order, isGmxAccount)).toThrow("Invalid external order swap transfers");
  });
});
