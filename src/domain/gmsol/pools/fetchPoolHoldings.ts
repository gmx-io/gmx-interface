import { address, type Base58EncodedBytes } from "@solana/kit";

import { GMSOL_LP_PROGRAM_ID } from "config/gmsol/program";
import {
  decodeSolanaTokenBalance,
  isSolanaEmptyAccount,
  getSolanaAssociatedTokenAddress,
  type SolanaBalanceToken,
} from "lib/solana/balances";
import { SOLANA_ACCOUNT_BATCH_TIMEOUT_MS } from "lib/solana/constants";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpcTracker } from "lib/solana/rpc";

import {
  decodeGmsolStakingPosition,
  GMSOL_LP_POSITION_FILTER,
  validateGmsolStakingController,
  type GmsolStakingPosition,
} from "./stakingAccounts";

export type GmsolPoolHolding = { walletBalance: bigint; stakedBalance: bigint; balance: bigint };
export type GmsolPoolHoldings = {
  tokens: Record<string, GmsolPoolHolding>;
  minSlot: bigint;
  maxSlot: bigint;
};

// The caller supplies only LP mints verified against the supported market/GLV read model.
export async function fetchGmsolPoolHoldings({
  owner,
  tokens,
  minContextSlot,
}: {
  owner: string;
  tokens: readonly SolanaBalanceToken[];
  minContextSlot?: bigint;
}): Promise<GmsolPoolHoldings> {
  const tracker = getSolanaRpcTracker();
  const rpc = tracker.getRpc();
  const tokenMap = new Map(tokens.map((token) => [token.address, token]));
  if (tokenMap.size !== tokens.length) throw new Error("Duplicate Solana pool mint");
  const walletAccounts = await Promise.all(
    tokens.map(async (token) => {
      const ata = await getSolanaAssociatedTokenAddress({
        owner,
        mint: token.address,
        tokenProgram: token.tokenProgram,
      });
      return { token, ata };
    })
  );
  const discover = async (minContextSlot?: bigint) => {
    const response = await retryUntilSolanaSlotReached(() =>
      rpc
        .getProgramAccounts(address(GMSOL_LP_PROGRAM_ID), {
          encoding: "base64",
          commitment: "confirmed",
          withContext: true,
          minContextSlot,
          filters: [
            { memcmp: { offset: 0n, bytes: GMSOL_LP_POSITION_FILTER as Base58EncodedBytes, encoding: "base58" } },
            { memcmp: { offset: 8n, bytes: owner as Base58EncodedBytes, encoding: "base58" } },
          ],
        })
        .send({ abortSignal: AbortSignal.timeout(SOLANA_ACCOUNT_BATCH_TIMEOUT_MS) })
    );
    const positions = await Promise.all(
      response.value.map(({ pubkey, account }) =>
        decodeGmsolStakingPosition({ account, positionAddress: pubkey, owner })
      )
    );
    return { slot: response.context.slot, positions: positions.filter((position) => tokenMap.has(position.mint)) };
  };
  try {
    // A bounded rediscovery detects positions created/closed while batches are read. Slots are
    // exposed as a range: minContextSlot prevents rollback but does not make batches atomic.
    for (let attempt = 0; attempt < 3; attempt++) {
      const discovered = await discover(minContextSlot);
      const addresses = [
        ...new Set([
          ...walletAccounts.map(({ ata }) => ata),
          ...discovered.positions.flatMap((position) => [position.address, position.controller, position.vault]),
        ]),
      ];
      const accounts = new Map<
        string,
        { owner: string; executable: boolean; data: readonly [string, "base64"] } | null
      >();
      let minSlot: bigint | undefined;
      let maxSlot = discovered.slot;
      for (let offset = 0; offset < addresses.length; offset += 100) {
        const batch = addresses.slice(offset, offset + 100);
        const response = await retryUntilSolanaSlotReached(() =>
          rpc
            .getMultipleAccounts(
              batch.map((value) => address(value)),
              {
                encoding: "base64",
                commitment: "confirmed",
                minContextSlot: maxSlot,
              }
            )
            .send({ abortSignal: AbortSignal.timeout(SOLANA_ACCOUNT_BATCH_TIMEOUT_MS) })
        );
        if (response.value.length !== batch.length) throw new Error("Incomplete Solana holdings batch");
        if (minSlot === undefined) minSlot = response.context.slot;
        maxSlot = response.context.slot;
        response.value.forEach((account, index) => accounts.set(batch[index], account));
      }
      const latest = await discover(maxSlot);
      if (!samePositions(discovered.positions, latest.positions)) continue;
      const holdings = Object.fromEntries(
        walletAccounts.map(({ token, ata }) => {
          const account = accounts.get(ata);
          const empty = !account || isSolanaEmptyAccount(account);
          const walletBalance = empty ? 0n : decodeSolanaTokenBalance({ account, token, owner, ata });
          return [token.address, { walletBalance, stakedBalance: 0n, balance: walletBalance }];
        })
      );
      let changed = false;
      for (const position of discovered.positions) {
        const account = accounts.get(position.address);
        if (!account) {
          changed = true;
          break;
        }
        const snapshot = await decodeGmsolStakingPosition({ account, positionAddress: position.address, owner });
        if (!samePositions([position], [snapshot])) {
          changed = true;
          break;
        }
        const controller = accounts.get(position.controller);
        const vault = accounts.get(position.vault);
        if (!controller || !vault) throw new Error("Missing Solana staking controller or vault");
        const globalState = await validateGmsolStakingController({ account: controller, position });
        const vaultBalance = decodeSolanaTokenBalance({
          account: vault,
          token: tokenMap.get(position.mint)!,
          owner: globalState,
          ata: position.vault,
        });
        if (vaultBalance < position.amount) throw new Error("Solana staking vault is below registered principal");
        holdings[position.mint].stakedBalance += position.amount;
        holdings[position.mint].balance += position.amount;
      }
      if (changed) continue;
      tracker.assertMainnet();
      return { tokens: holdings, minSlot: minSlot ?? discovered.slot, maxSlot };
    }
    throw new Error("Solana pool holdings changed during reading; retry the complete snapshot");
  } catch (error) {
    tracker.fallbackTracker.reportFailure(tracker.endpoint);
    throw error;
  }
}

function samePositions(left: GmsolStakingPosition[], right: GmsolStakingPosition[]) {
  const entries = new Map(right.map((position) => [position.address, position]));
  return (
    left.length === entries.size &&
    left.every((position) => {
      const next = entries.get(position.address);
      return (
        next &&
        position.owner === next.owner &&
        position.controller === next.controller &&
        position.mint === next.mint &&
        position.vault === next.vault &&
        position.amount === next.amount
      );
    })
  );
}
