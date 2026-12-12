import { useEffect, useMemo, useState } from "react";

import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import type { PoolsDetailsState } from "context/PoolsDetailsContext/PoolsDetailsContext";
import { Mode, Operation } from "domain/synthetics/markets/types";
import type { TokensData } from "domain/synthetics/tokens";
import type { ERC20Address, NativeTokenSupportedAddress } from "domain/tokens";
import { EMPTY_ARRAY } from "lib/objects";
import { useReactRouterSearchParam } from "lib/useReactRouterSearchParam";
import useRouteQuery from "lib/useRouteQuery";

type ConversionRoutePreference = PoolsDetailsState["conversionRoutePreference"];
type FocusedInput = PoolsDetailsState["focusedInput"];

export function isGmsolPoolAddress(address: string | null | undefined) {
  return Boolean(
    address &&
      (GMSOL_MARKETS.some((market) => market.marketTokenAddress === address) ||
        GMSOL_GLVS.some((glv) => glv.address === address))
  );
}

// Populate the shared form state without mounting EVM token requests, GMX Account
// funding or bridge state. The transaction/preview adapter reads this same state.
export function useGmsolPoolsDetailsState({
  enabled,
  withdrawalMarketTokensData,
}: {
  enabled: boolean;
  withdrawalMarketTokensData: TokensData | undefined;
}): PoolsDetailsState | undefined {
  const [requestedAddress, setGlvOrMarketAddress] = useReactRouterSearchParam("market");
  const query = useRouteQuery();
  const glvOrMarketAddress = isGmsolPoolAddress(requestedAddress) ? requestedAddress : undefined;
  const requestedOperation = query.get("operation");
  const [operation, setOperation] = useState(Operation.Deposit);
  const [mode, setMode] = useState(Mode.Single);
  const [selectedMarketAddressForGlv, setSelectedMarketAddressForGlv] = useState<string>();
  const [focusedInput, setFocusedInput] = useState<FocusedInput>("market");
  const [firstTokenAddress, setFirstTokenAddress] = useState<ERC20Address | NativeTokenSupportedAddress>();
  const [secondTokenAddress, setSecondTokenAddress] = useState<ERC20Address | NativeTokenSupportedAddress>();
  const [firstTokenInputValue, setFirstTokenInputValue] = useState("");
  const [secondTokenInputValue, setSecondTokenInputValue] = useState("");
  const [marketOrGlvTokenInputValue, setMarketOrGlvTokenInputValue] = useState("");
  const [isMarketForGlvSelectedManually, setIsMarketForGlvSelectedManually] = useState(false);
  const [isFirstTokenPinned, setIsFirstTokenPinned] = useState(false);
  const [isTransitRoute, setIsTransitRoute] = useState(false);
  const [transitAmountOut, setTransitAmountOut] = useState<bigint>();
  const [conversionRoutePreference, setConversionRoutePreference] = useState<ConversionRoutePreference>("auto");
  const [paySource, setPaySource] = useState<PoolsDetailsState["paySource"]>("settlementChain");
  useEffect(() => {
    if (
      requestedOperation === Operation.Deposit ||
      requestedOperation === Operation.Withdrawal ||
      requestedOperation === Operation.Shift
    )
      setOperation(requestedOperation);
  }, [requestedOperation]);
  useEffect(() => {
    // A deep-link or pool switch must not reuse the previous pool's amounts or route.
    setFirstTokenInputValue("");
    setSecondTokenInputValue("");
    setMarketOrGlvTokenInputValue("");
    setFirstTokenAddress(undefined);
    setSecondTokenAddress(undefined);
    setSelectedMarketAddressForGlv(undefined);
  }, [glvOrMarketAddress]);
  return useMemo(
    () =>
      enabled
        ? {
            glvOrMarketAddress,
            selectedMarketAddressForGlv,
            operation,
            mode,
            withdrawalMarketTokensData,
            focusedInput,
            paySource,
            firstTokenAddress,
            secondTokenAddress,
            firstTokenInputValue,
            secondTokenInputValue,
            marketOrGlvTokenInputValue,
            isMarketForGlvSelectedManually,
            isFirstTokenPinned,
            isTransitRoute,
            transitAmountOut,
            conversionRoutePreference,
            multichainTokensResult: {
              tokenChainDataArray: EMPTY_ARRAY,
              isPriceDataLoading: false,
              isBalanceDataLoading: false,
            },
            setOperation,
            setMode,
            setGlvOrMarketAddress,
            setSelectedMarketAddressForGlv,
            setFocusedInput,
            setPaySource,
            setFirstTokenAddress,
            setSecondTokenAddress,
            setFirstTokenInputValue,
            setSecondTokenInputValue,
            setMarketOrGlvTokenInputValue,
            setIsMarketForGlvSelectedManually,
            setIsFirstTokenPinned,
            setIsTransitRoute,
            setTransitAmountOut,
            setConversionRoutePreference,
          }
        : undefined,
    [
      enabled,
      glvOrMarketAddress,
      selectedMarketAddressForGlv,
      operation,
      mode,
      withdrawalMarketTokensData,
      focusedInput,
      paySource,
      firstTokenAddress,
      secondTokenAddress,
      firstTokenInputValue,
      secondTokenInputValue,
      marketOrGlvTokenInputValue,
      isMarketForGlvSelectedManually,
      isFirstTokenPinned,
      isTransitRoute,
      transitAmountOut,
      conversionRoutePreference,
      setGlvOrMarketAddress,
    ]
  );
}
