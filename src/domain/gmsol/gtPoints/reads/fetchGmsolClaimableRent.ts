import { address, type Base58EncodedBytes } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { fetchSolanaAccounts, getSolanaRpcTracker } from "lib/solana/rpc";

import type { GtRentAccount } from "components/GtPoints/gtPointsTypes";

import {
  decodeGmsolGtExchange,
  decodeGmsolGtExchangeVault,
  GMSOL_GT_EXCHANGE_FILTER,
  GT_EXCHANGE_ACCOUNT_SIZE,
  selectClaimableGmsolRent,
  selectGmsolRentCandidates,
  type GmsolDecodedGtExchange,
  type GmsolDecodedGtExchangeVault,
} from "../decoders/gtExchangeDecoder";
import { fetchGmsolRentSellRequests } from "../sqd/gtBuybackSqdReads";

export type GmsolClaimableRentItem = GtRentAccount & {
  exchange: string;
  vault: string;
  owner: string;
  rentReceiver: string;
  store: string;
};

export type GmsolClaimableRentSnapshot = {
  accounts: GmsolClaimableRentItem[];
  totalLamports: bigint;
};

async function fetchOwnerGtExchangesViaRpc(owner: string): Promise<GmsolDecodedGtExchange[]> {
  const tracker = getSolanaRpcTracker();
  const rpc = tracker.getRpc();
  try {
    const response = await rpc
      .getProgramAccounts(address(GMSOL_STORE_PROGRAM_ID), {
        encoding: "base64",
        commitment: "confirmed",
        filters: [
          { dataSize: BigInt(GT_EXCHANGE_ACCOUNT_SIZE) },
          { memcmp: { offset: 0n, bytes: GMSOL_GT_EXCHANGE_FILTER as Base58EncodedBytes, encoding: "base58" } },
          { memcmp: { offset: 24n, bytes: owner as Base58EncodedBytes, encoding: "base58" } },
          { memcmp: { offset: 56n, bytes: GMSOL_STORE_ADDRESS as Base58EncodedBytes, encoding: "base58" } },
        ],
      })
      .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });

    tracker.assertMainnet();
    return response
      .filter((entry) => entry.account.owner === GMSOL_STORE_PROGRAM_ID)
      .map((entry) => decodeGmsolGtExchange(entry.account, entry.pubkey));
  } catch (error) {
    tracker.fallbackTracker.reportFailure(tracker.endpoint);
    throw error;
  }
}

export async function fetchGmsolClaimableRent(owner: string): Promise<GmsolClaimableRentSnapshot> {
  const scope = {
    owner,
    store: GMSOL_STORE_ADDRESS,
    program: GMSOL_STORE_PROGRAM_ID,
  };

  const [rpcAccounts, sqdRequests] = await Promise.all([
    fetchOwnerGtExchangesViaRpc(owner),
    fetchGmsolRentSellRequests(owner),
  ]);

  const candidates = selectGmsolRentCandidates(rpcAccounts, sqdRequests, scope);
  if (candidates.length === 0) {
    return { accounts: [], totalLamports: 0n };
  }

  const vaultAddresses = [...new Set(candidates.map((item) => item.vault))];
  const vaultAccounts = await fetchSolanaAccounts(vaultAddresses.map((vault) => address(vault)));
  const vaults = new Map<string, GmsolDecodedGtExchangeVault>();
  vaultAccounts.forEach((vaultAccount, index) => {
    if (!vaultAccount || vaultAccount.owner !== GMSOL_STORE_PROGRAM_ID) return;
    vaults.set(vaultAddresses[index]!, decodeGmsolGtExchangeVault(vaultAccount));
  });

  const claimable = selectClaimableGmsolRent({ candidates, vaults, scope });
  const sortedAccounts: GmsolClaimableRentItem[] = [...claimable.accounts]
    .sort((a, b) => b.createdAt - a.createdAt || a.exchange.localeCompare(b.exchange))
    .map((item) => ({
      id: item.exchange,
      kind: "saleRequest" as const,
      createdAt: item.createdAt,
      sol: item.lamports,
      exchange: item.exchange,
      vault: item.vault,
      owner: item.owner,
      rentReceiver: item.rentReceiver,
      store: item.store,
    }));

  return {
    accounts: sortedAccounts,
    totalLamports: claimable.totalLamports,
  };
}
