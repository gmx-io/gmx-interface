import { address } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpc } from "lib/solana/rpc";

import {
  GMSOL_RENT_ACCOUNT_SIZES,
  getGmsolAccountPreparationCost,
  type GmsolAccountPreparation,
  type GmsolCreatedAccounts,
  type GmsolRentExemptMinimums,
  type GmsolTransactionSolCost,
} from "./solReserve";
import { requireGmsol } from "./validateTransaction";

type Cost = Omit<GmsolTransactionSolCost, "networkFee"> & { preparations: readonly GmsolAccountPreparation[] };

/** Current simulation pays its actual costs. Reserve only unique, still missing preparation in later messages. */
export async function getGmsolRemainingSolCosts({
  costs,
  currentIndex,
  minContextSlot,
  rent,
}: {
  costs: readonly Cost[];
  currentIndex: number;
  minContextSlot: bigint | undefined;
  rent: GmsolRentExemptMinimums;
}) {
  const later = costs.slice(currentIndex + 1);
  const preparations = [
    ...new Map(later.flatMap((cost) => cost.preparations).map((item) => [item.address, item])).values(),
  ];
  const prepared = new Set(
    costs.slice(0, currentIndex + 1).flatMap((cost) => cost.preparations.map((item) => item.address))
  );
  let rentCredit = 0n;
  if (preparations.length) {
    const { value } = await retryUntilSolanaSlotReached(() =>
      getSolanaRpc()
        .getMultipleAccounts(
          preparations.map((item) => address(item.address)),
          {
            encoding: "base64",
            commitment: "confirmed",
            minContextSlot,
          }
        )
        .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) })
    );
    requireGmsol(value.length === preparations.length, "Incomplete preparation account read");
    value.forEach((account, index) => {
      if (!account) return;
      const item = preparations[index];
      const isTokenAccount = item.kind === "walletTokenAccount" || item.kind === "escrowTokenAccount";
      const expectedProgram = isTokenAccount ? SOLANA_TOKEN_PROGRAM_ID : GMSOL_STORE_PROGRAM_ID;
      const expectedSize =
        item.kind === "walletTokenAccount" || item.kind === "escrowTokenAccount"
          ? GMSOL_RENT_ACCOUNT_SIZES.tokenAccount
          : GMSOL_RENT_ACCOUNT_SIZES[item.kind];
      if (account.owner === expectedProgram && account.space === BigInt(expectedSize)) {
        prepared.add(item.address);
      } else if (
        !prepared.has(item.address) &&
        isTokenAccount &&
        account.owner === SOLANA_SYSTEM_PROGRAM_ID &&
        !account.executable &&
        account.space === 0n &&
        account.data[0] === ""
      ) {
        // SPL ATA initialization tops up an empty System account rather than paying its rent twice.
        rentCredit += account.lamports < rent.tokenAccount ? account.lamports : rent.tokenAccount;
      }
    });
  }
  const remainingCosts = later.map((cost) => {
    const adjusted = { ...cost, createdAccounts: { ...cost.createdAccounts } };
    for (const item of cost.preparations) {
      if (prepared.has(item.address)) {
        const preparation = getGmsolAccountPreparationCost(item);
        adjusted.keeperLamports -= preparation.keeperLamports;
        for (const kind of Object.keys(preparation.createdAccounts) as (keyof GmsolCreatedAccounts)[]) {
          adjusted.createdAccounts[kind] -= preparation.createdAccounts[kind];
        }
      }
      prepared.add(item.address);
    }
    return adjusted;
  });
  return { costs: remainingCosts, rentCredit };
}
