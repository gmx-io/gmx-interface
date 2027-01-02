import isEqual from "lodash/isEqual";
import { decodeFunctionData, isAddressEqual, parseAbi, type Address, type Hex } from "viem";

import type { ContractsChainId } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import { convertTokenAddress, getWrappedToken, NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { getExternalCallsPayload, type BatchOrderTxnParams } from "sdk/utils/orderTransactions";
import type { ExternalSwapQuote } from "sdk/utils/trade/types";

const kyberSwapAbi = parseAbi([
  "struct SwapDescription { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct SwapExecution { address callTarget; address approveTarget; bytes targetData; SwapDescription desc; bytes clientData; }",
  "function swap(SwapExecution execution)",
  "function swapGeneric(SwapExecution execution)",
  "function swapSimpleMode(address caller, SwapDescription desc, bytes executorData, bytes clientData)",
]);

const ALLOWED_KYBER_ORDER_SWAP_FLAGS = 0x220n;

export function getExternalOrderSwapMinimum(chainId: ContractsChainId, quote: ExternalSwapQuote): bigint | undefined {
  const handler = getContract(chainId, "ExternalHandler");
  const router = getContract(chainId, "KyberSwapRouter");
  const slippage = quote.slippage;
  if (
    quote.txnData.value !== 0n ||
    slippage === undefined ||
    !Number.isInteger(slippage) ||
    slippage < 0 ||
    slippage >= 10_000 ||
    quote.amountIn <= 0n ||
    quote.amountOut <= 0n
  ) {
    return undefined;
  }

  try {
    if (
      !isAddressEqual(quote.receiver as Address, handler as Address) ||
      !isAddressEqual(quote.txnData.to as Address, router as Address)
    ) {
      return undefined;
    }

    const decoded = decodeFunctionData({ abi: kyberSwapAbi, data: quote.txnData.data as Hex });
    const desc = decoded.functionName === "swapSimpleMode" ? decoded.args[1] : decoded.args[0].desc;
    const inputToken = convertTokenAddress(chainId, quote.inTokenAddress, "wrapped") as Address;
    const outputToken = convertTokenAddress(chainId, quote.outTokenAddress, "wrapped") as Address;
    const minimum = (quote.amountOut * BigInt(10_000 - slippage)) / 10_000n;

    if (
      !isAddressEqual(desc.srcToken, inputToken) ||
      !isAddressEqual(desc.dstToken, outputToken) ||
      !isAddressEqual(desc.dstReceiver, handler as Address) ||
      desc.amount !== quote.amountIn ||
      desc.minReturnAmount <= 0n ||
      desc.minReturnAmount < minimum ||
      desc.minReturnAmount > quote.amountOut ||
      desc.feeReceivers.length !== 0 ||
      desc.feeAmounts.length !== 0 ||
      desc.permit !== "0x" ||
      (desc.flags & ~ALLOWED_KYBER_ORDER_SWAP_FLAGS) !== 0n
    ) {
      return undefined;
    }

    return desc.minReturnAmount;
  } catch {
    return undefined;
  }
}

export function assertExternalOrderSwaps({
  chainId,
  batch,
  isGmxAccount,
  relayFee,
}: {
  chainId: ContractsChainId;
  batch: BatchOrderTxnParams;
  isGmxAccount: boolean;
  relayFee?: { feeToken: string; feeSwapPath: readonly string[] };
}) {
  const withExternalSwap = batch.createOrderParams.filter(
    (entry) => entry.params?.externalSwapQuote || entry.tokenTransfersParams?.externalCalls
  );

  if (!withExternalSwap.length) return;

  const [entry] = withExternalSwap;
  const { params, orderPayload, tokenTransfersParams } = entry;
  const quote = params?.externalSwapQuote;
  const receiver = params?.receiver;
  const vault = getContract(chainId, "OrderVault");
  const handler = getContract(chainId, "ExternalHandler");
  if (
    withExternalSwap.length !== 1 ||
    entry !== batch.createOrderParams[0] ||
    params?.chainId !== chainId ||
    !quote ||
    !receiver ||
    !("payTokenAddress" in params) ||
    !tokenTransfersParams?.sendExecutionFeeAfterExternalCalls
  ) {
    throw new Error("Invalid external order swap");
  }

  const minimum = getExternalOrderSwapMinimum(chainId, quote);
  const output = convertTokenAddress(chainId, quote.outTokenAddress, "wrapped");
  const requestedOutput = "receiveTokenAddress" in params ? params.receiveTokenAddress : params.collateralTokenAddress;
  const wrappedToken = getWrappedToken(chainId).address;
  const paysFeeInOutput = relayFee?.feeToken === output;

  if (
    minimum === undefined ||
    minimum < (quote.desiredAmountOut ?? 0n) ||
    quote.inTokenAddress !== params.payTokenAddress ||
    params.payTokenAmount !== quote.amountIn ||
    output !== convertTokenAddress(chainId, requestedOutput, "wrapped") ||
    orderPayload.addresses.initialCollateralToken !== output ||
    orderPayload.addresses.swapPath.length !== 0 ||
    orderPayload.numbers.initialCollateralDeltaAmount !== 0n ||
    ("receiveTokenAddress" in params && orderPayload.numbers.minOutputAmount !== minimum) ||
    (paysFeeInOutput && (output !== wrappedToken || relayFee?.feeSwapPath.length))
  ) {
    throw new Error("Invalid external order swap amounts");
  }

  const refundReceiver = isGmxAccount ? getContract(chainId, "MultichainVault") : receiver;
  if (
    !isEqual(
      tokenTransfersParams.externalCalls,
      getExternalCallsPayload({
        chainId,
        account: refundReceiver,
        quote,
        orderVaultReceiver: vault,
      })
    ) ||
    !isEqual(
      tokenTransfersParams.tokenTransfers.filter(({ amount }) => amount > 0n),
      [
        { tokenAddress: NATIVE_TOKEN_ADDRESS, destination: vault, amount: orderPayload.numbers.executionFee },
        { tokenAddress: params.payTokenAddress, destination: handler, amount: quote.amountIn },
      ].filter(({ amount }) => amount > 0n)
    )
  ) {
    throw new Error("Invalid external order swap transfers");
  }
}
