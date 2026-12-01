import { ReactNode, useMemo } from "react";

import { useGmMarketsApy } from "domain/synthetics/markets/useGmMarketsApy";
import { usePoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useUserEarnings } from "domain/synthetics/markets/useUserEarnings";
import { useChainId } from "lib/chains";
import useWallet from "lib/wallets/useWallet";

import { PoolsDataProvider, type PoolsData } from "./PoolsDataContext";

const EMPTY_PERFORMANCE: PoolsData["performance"] = { performance: {}, error: undefined, isLoading: false };
const EMPTY_SNAPSHOTS: PoolsData["snapshots"] = { performanceSnapshots: {}, error: undefined, isLoading: false };

export function EvmPoolsDataProvider({
  children,
  tvl,
  performance = EMPTY_PERFORMANCE,
  snapshots = EMPTY_SNAPSHOTS,
}: {
  children: ReactNode;
  tvl?: bigint;
  performance?: PoolsData["performance"];
  snapshots?: PoolsData["snapshots"];
}) {
  const { chainId, srcChainId } = useChainId();
  const { timeRange } = usePoolsTimeRange();
  const apy = useGmMarketsApy(chainId, srcChainId, { period: timeRange });
  const earnings = useUserEarnings(chainId, srcChainId);
  const { active } = useWallet();
  const value = useMemo(
    (): PoolsData => ({ apy, performance, snapshots, earnings, tvl, isWalletConnected: active }),
    [apy, performance, snapshots, earnings, tvl, active]
  );
  return <PoolsDataProvider value={value}>{children}</PoolsDataProvider>;
}
