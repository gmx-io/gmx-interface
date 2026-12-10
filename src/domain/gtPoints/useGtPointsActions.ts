import { useCallback, useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import type {
  GmsolGtActionErrorKind,
  GmsolProgramBatchOutcome,
} from "domain/gmsol/gtPoints/actions/sendGmsolProgramBatch";
import type { getSolanaBalancesKey } from "domain/gmsol/useGmsolWalletBalances";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { isGtPointsSwrKey } from "./gtPointsKeys";

export function useGtPointsActions() {
  const { mutate } = useSWRConfig();
  const solanaWallet = useSolanaWalletSession();
  const owner = solanaWallet.address;

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<{ kind: GmsolGtActionErrorKind; message: string } | undefined>(
    undefined
  );
  // A state flag is read from a stale closure on a fast double click; the ref is not.
  const inFlightRef = useRef(false);

  useEffect(() => {
    setIsSubmitting(false);
    setActionError(undefined);
  }, [owner]);

  const clearError = useCallback(() => {
    setActionError(undefined);
  }, []);

  const revalidateGtPointsAndBalances = useCallback(
    async (targetOwner: string | undefined) => {
      const tasks: Promise<unknown>[] = [mutate(isGtPointsSwrKey)];
      if (targetOwner) {
        // Typed against the owner's key; a static import of domain/gmsol would break the lazy boundary.
        const balancesKey: ReturnType<typeof getSolanaBalancesKey> = ["solanaBalances", SOLANA_NETWORK_ID, targetOwner];
        tasks.push(mutate(balancesKey));
      }
      await Promise.allSettled(tasks);
    },
    [mutate]
  );

  const runAction = useCallback(
    async (
      execute: (onBatchConfirmed: () => Promise<void>) => Promise<GmsolProgramBatchOutcome>
    ): Promise<GmsolProgramBatchOutcome> => {
      if (inFlightRef.current) {
        return { results: [], confirmedSignatures: [] };
      }
      inFlightRef.current = true;
      const startOwner = owner;
      setIsSubmitting(true);
      setActionError(undefined);
      try {
        const outcome = await execute(async () => {
          await revalidateGtPointsAndBalances(startOwner);
        });
        if (outcome.error) {
          const { classifyGmsolGtActionError } = await import(
            "domain/gmsol/gtPoints/actions/sendGmsolProgramBatch"
          );
          setActionError(classifyGmsolGtActionError(outcome.error));
        }
        return outcome;
      } catch (error) {
        const { classifyGmsolGtActionError } = await import(
          "domain/gmsol/gtPoints/actions/sendGmsolProgramBatch"
        );
        const classified = classifyGmsolGtActionError(error);
        setActionError(classified);
        return {
          results: [],
          confirmedSignatures: [],
          error: error instanceof Error ? error : new Error(classified.message),
        };
      } finally {
        inFlightRef.current = false;
        setIsSubmitting(false);
      }
    },
    [owner, revalidateGtPointsAndBalances]
  );

  const claimStakingGt = useCallback(
    (positionIds: readonly string[]) =>
      runAction(async (onBatchConfirmed) => {
        const { submitClaimStakingGt } = await import("domain/gmsol/gtPoints/actions/claimStakingGt");
        return submitClaimStakingGt({
          positionAddresses: positionIds,
          onBatchConfirmed: () => onBatchConfirmed(),
        });
      }),
    [runAction]
  );

  const unstakeLp = useCallback(
    (positionIds: readonly string[]) =>
      runAction(async (onBatchConfirmed) => {
        const { submitUnstakeGmsolLp } = await import("domain/gmsol/gtPoints/actions/unstakeGmsolLp");
        return submitUnstakeGmsolLp({
          positionAddresses: positionIds,
          onBatchConfirmed: () => onBatchConfirmed(),
        });
      }),
    [runAction]
  );

  const claimAccountRent = useCallback(
    (exchangeIds: readonly string[]) =>
      runAction(async (onBatchConfirmed) => {
        const { submitClaimGtAccountRent } = await import("domain/gmsol/gtPoints/actions/claimGtAccountRent");
        return submitClaimGtAccountRent({
          exchangeAddresses: exchangeIds,
          onBatchConfirmed: () => onBatchConfirmed(),
        });
      }),
    [runAction]
  );

  return {
    isSubmitting,
    actionError,
    clearError,
    claimStakingGt,
    unstakeLp,
    claimAccountRent,
  };
}
