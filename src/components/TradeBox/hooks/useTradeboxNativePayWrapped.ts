import { useLayoutEffect } from "react";
import { useLatest } from "react-use";

import { OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { Token } from "sdk/utils/tokens/types";

export function useTradeboxNativePayWrapped({
  register,
  isIncrease,
  fromToken,
  collateralTokenAddress,
  setFromTokenAddress,
}: {
  register: OrderTxnSender["registerNativePayWrapped"];
  isIncrease: boolean;
  fromToken: Token | undefined;
  collateralTokenAddress: string | undefined;
  setFromTokenAddress: (address: string) => void;
}) {
  // The prompt (or a stored-status check from another modal) can finish after the selection has changed.
  const switchPay = useLatest(() => {
    if (
      !isIncrease ||
      !fromToken?.isNative ||
      fromToken.address !== NATIVE_TOKEN_ADDRESS ||
      !collateralTokenAddress ||
      fromToken.wrappedAddress !== collateralTokenAddress
    ) {
      return false;
    }
    setFromTokenAddress(collateralTokenAddress);
    return true;
  });

  useLayoutEffect(
    () => register({ origin: OrderTxnOrigin.Tradebox, onNativePayWrapped: () => switchPay.current() }),
    [register, switchPay]
  );
}
