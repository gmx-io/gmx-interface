import { address } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpc } from "lib/solana/rpc";

import {
  GMSOL_RENT_ACCOUNT_SIZES,
  getGmsolPositionPreparationCost,
  type GmsolAccountPreparation,
  type GmsolTransactionSolCost,
} from "./solReserve";
import { requireGmsol } from "./validateTransaction";

type Cost = Omit<GmsolTransactionSolCost, "networkFee"> & { preparations: readonly GmsolAccountPreparation[] };

/** Current simulation pays its actual costs. Reserve only unique, still missing preparation in later messages. */
export async function getGmsolRemainingSolCosts(
  costs: readonly Cost[],
  currentIndex: number,
  minContextSlot: bigint | undefined
) {
  const later = costs.slice(currentIndex + 1);
  const preparations = [
    ...new Map(later.flatMap((cost) => cost.preparations).map((item) => [item.address, item])).values(),
  ];
  const prepared = new Set(
    costs.slice(0, currentIndex + 1).flatMap((cost) => cost.preparations.map((item) => item.address))
  );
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
      // A funded System account still needs initialization; unrelated or malformed accounts cannot save rent.
      const expectedProgram = item.kind === "tokenAccount" ? SOLANA_TOKEN_PROGRAM_ID : GMSOL_STORE_PROGRAM_ID;
      if (account.owner === expectedProgram && account.space === BigInt(GMSOL_RENT_ACCOUNT_SIZES[item.kind])) {
        prepared.add(item.address);
      }
    });
  }
  return later.map((cost) => {
    const adjusted = { ...cost, createdAccounts: { ...cost.createdAccounts } };
    for (const item of cost.preparations) {
      if (prepared.has(item.address)) {
        if (item.kind === "position") {
          const preparation = getGmsolPositionPreparationCost(item.isPureMarket === true);
          adjusted.keeperLamports -= preparation.keeperLamports;
          for (const kind of Object.keys(preparation.createdAccounts) as (keyof typeof preparation.createdAccounts)[]) {
            adjusted.createdAccounts[kind] -= preparation.createdAccounts[kind];
          }
        } else adjusted.createdAccounts[item.kind]--;
      }
      prepared.add(item.address);
    }
    return adjusted;
  });
}
