import { useMemo } from "react";

import { useOrphanVestingData } from "domain/vesting/useOrphanVestingData";
import useVestingData from "domain/vesting/useVestingData";
import type { ContractsChainId } from "sdk/configs/chains";

import { getReservedForVestingAmount } from "./unstakeRequests";
import { useSbfGmxBalance } from "./useSbfGmxBalance";

export function useReservedForVestingAmount(
  chainId: ContractsChainId,
  account: string | undefined,
  stakedAmount: bigint
) {
  const sbfGmxBalance = useSbfGmxBalance(chainId, account);
  const vestingData = useVestingData(account, chainId);
  const { orphanVaultData } = useOrphanVestingData(chainId, account);
  const gmxVaultPairAmount = vestingData?.gmxVesterPairAmount;
  const orphanPairAmount = orphanVaultData?.reservedAmount;

  return useMemo(
    () =>
      getReservedForVestingAmount({
        stakedAmount,
        sbfGmxBalance,
        vaultPairAmount: (gmxVaultPairAmount ?? 0n) + (orphanPairAmount ?? 0n),
      }),
    [stakedAmount, sbfGmxBalance, gmxVaultPairAmount, orphanPairAmount]
  );
}
