import { useMemo } from "react";
import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useChainId } from "lib/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { getGmsolEstimatedTradingGtReward } from "sdk/utils/gmsol";

import { GT_DECIMALS } from "components/GtPoints/gtPointsTypes";

import { getGtMarketGtMintingEnabledKey } from "./gtPointsKeys";
import { useGtBalanceAndPrice } from "./useGtBalanceAndPrice";

/**
 * Computes estimated Solana GT trading reward (`Est. GT reward`) for TradeBox and PositionSeller
 * when `tradeMath === "gmsol"` and the action is a position increase/decrease (not a swap).
 * A market with GT minting off mints nothing, so its estimate is 0.
 */
export function useTradeboxSolanaGtReward({
  enabled,
  marketTokenAddress,
  netOrderFeeUsd30,
}: {
  enabled: boolean;
  marketTokenAddress: string | undefined;
  netOrderFeeUsd30: bigint | undefined;
}) {
  const { networkId } = useChainId();
  const solanaWallet = useSolanaWalletSession();
  const isSolana = networkId === SOLANA_NETWORK_ID && enabled;
  const owner = solanaWallet.address;

  const gtState = useGtBalanceAndPrice(owner, { enabled: isSolana });

  const { data: isGtMintingEnabled } = useSWR<boolean>(
    isSolana && marketTokenAddress ? getGtMarketGtMintingEnabledKey(marketTokenAddress) : null,
    async ([, , marketToken]: ReturnType<typeof getGtMarketGtMintingEnabledKey>) => {
      const { fetchGmsolMarketGtMintingEnabled } = await import(
        "domain/gmsol/gtPoints/reads/fetchGmsolMarketGtMintingEnabled"
      );
      return fetchGmsolMarketGtMintingEnabled(marketToken);
    },
    { refreshInterval: CONFIG_UPDATE_INTERVAL, revalidateOnFocus: false }
  );

  return useMemo(() => {
    const store = gtState.store;
    const empty = {
      rewardGt: undefined,
      mintingPriceUsd: gtState.mintingPriceUsd,
      gtDecimals: gtState.gtDecimals ?? GT_DECIMALS,
    };
    // Unknown flag: no estimate rather than a reward the market may not mint.
    if (!isSolana || !store || isGtMintingEnabled === undefined) {
      return empty;
    }
    if (!isGtMintingEnabled) {
      return { ...empty, rewardGt: 0n, gtDecimals: store.decimals };
    }
    if (netOrderFeeUsd30 === undefined || netOrderFeeUsd30 <= 0n) {
      return empty;
    }

    const rewardGt = getGmsolEstimatedTradingGtReward({
      netOrderFeeUsd30,
      mintingCostRaw: store.mintingCost,
      unmintedFeeRemainderUsd20: gtState.unmintedFeeRemainderUsd20,
    });

    return {
      rewardGt,
      mintingPriceUsd: gtState.mintingPriceUsd,
      gtDecimals: store.decimals,
    };
  }, [
    gtState.gtDecimals,
    gtState.mintingPriceUsd,
    gtState.store,
    gtState.unmintedFeeRemainderUsd20,
    isGtMintingEnabled,
    isSolana,
    netOrderFeeUsd30,
  ]);
}
