import { useEffect, useMemo } from "react";

import { formatAmountFree } from "lib/numbers";
import type { SwapRouting } from "sdk/utils/swap/types";
import type { TokenData } from "sdk/utils/tokens/types";

/**
 * Keeps only Solana tokens that can participate in a swap or SOL<->WSOL wrap/unwrap.
 * Single-token collateral pools (e.g. USDT-USDT) have no edge to another token and Solana has no external aggregator.
 */
export function filterSolanaSwapTokens(swapTokens: TokenData[], swapRouting: SwapRouting | undefined): TokenData[] {
  if (!swapRouting) {
    return swapTokens;
  }

  return swapTokens.filter((token) => {
    if (token.isNative || token.isWrapped) {
      return true;
    }

    const neighbors = swapRouting.graph[token.address];
    return neighbors !== undefined && Object.keys(neighbors).some((neighbor) => neighbor !== token.address);
  });
}

/**
 * Paying WSOL on Solana only unwraps it: closing the wallet's WSOL account returns every lamport,
 * so the receive token is native SOL and the amount is the whole WSOL balance.
 */
export function getIsSolanaUnwrapAll({
  isSolana,
  isSwap,
  fromToken,
}: {
  isSolana: boolean;
  isSwap: boolean;
  fromToken: TokenData | undefined;
}) {
  return isSolana && isSwap && fromToken?.isWrapped === true;
}

/** Receive options while paying WSOL: native SOL only. Other pay tokens keep every swap token. */
export function getSolanaSwapReceiveTokens({
  isUnwrapAll,
  swapTokens,
}: {
  isUnwrapAll: boolean;
  swapTokens: TokenData[];
}) {
  return isUnwrapAll ? swapTokens.filter((token) => token.isNative) : swapTokens;
}

/** Keeps the Solana WSOL unwrap form fixed: native SOL as the receive token and the whole WSOL balance as the amount. */
export function useSolanaUnwrapAll({
  isSolana,
  isSwap,
  fromToken,
  fromTokenBalance,
  fromTokenInputValue,
  toTokenAddress,
  swapTokens,
  setToTokenAddress,
  setFocusedInput,
  setFromTokenInputValue,
}: {
  isSolana: boolean;
  isSwap: boolean;
  fromToken: TokenData | undefined;
  fromTokenBalance: bigint | undefined;
  fromTokenInputValue: string;
  toTokenAddress: string | undefined;
  swapTokens: TokenData[];
  setToTokenAddress: (address: string) => void;
  setFocusedInput: (input: "from") => void;
  setFromTokenInputValue: (value: string, resetPriceImpactAndSwapSlippage?: boolean) => void;
}) {
  const isUnwrapAll = getIsSolanaUnwrapAll({ isSolana, isSwap, fromToken });
  const receiveSwapTokens = useMemo(
    () => getSolanaSwapReceiveTokens({ isUnwrapAll, swapTokens }),
    [isUnwrapAll, swapTokens]
  );
  const nativeAddress = isUnwrapAll ? receiveSwapTokens[0]?.address : undefined;
  const inputValue =
    isUnwrapAll && fromToken && fromTokenBalance !== undefined
      ? formatAmountFree(fromTokenBalance, fromToken.decimals)
      : undefined;

  useEffect(() => {
    if (!isUnwrapAll) return;
    if (nativeAddress && toTokenAddress !== nativeAddress) {
      setToTokenAddress(nativeAddress);
    }
    if (inputValue !== undefined && fromTokenInputValue !== inputValue) {
      setFocusedInput("from");
      setFromTokenInputValue(inputValue, true);
    }
  }, [
    fromTokenInputValue,
    inputValue,
    isUnwrapAll,
    nativeAddress,
    setFocusedInput,
    setFromTokenInputValue,
    setToTokenAddress,
    toTokenAddress,
  ]);

  return { isUnwrapAll, receiveSwapTokens };
}
