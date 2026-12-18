import { getConnectorClient } from "@wagmi/core";
import { getAddress, isAddressEqual, recoverMessageAddress, type Address } from "viem";
import { signMessage } from "viem/actions";

import { withFallback } from "lib/withFallback";

import { AccountType, getAccountTypeByBytecode } from "./useAccountType";
import { getPublicClientWithRpc, getWagmiConfig } from "./walletConfig";

export type WalletType = "regular" | "contract" | "unverified";

const WALLET_TYPE_READ_TIMEOUT_MS = 10_000;

const WALLET_OWNERSHIP_MESSAGE =
  "Confirm that you control this wallet to use funds from other networks on GMX.\n\nThis signature is free and does not send a transaction.";

const PROVEN_WALLET_TYPES = new Map<string, WalletType>();

export function getProvenWalletType(address: string): WalletType {
  return PROVEN_WALLET_TYPES.get(getAddress(address)) ?? "unverified";
}

async function readWalletType(address: string, chainId: number): Promise<WalletType> {
  const client = getPublicClientWithRpc(chainId);
  const blockNumber = await client.getBlockNumber();
  const [bytecode, nonce] = await Promise.all([
    client.getCode({ address, blockNumber }),
    client.getTransactionCount({ address, blockNumber }),
  ]);

  switch (getAccountTypeByBytecode(bytecode)) {
    case AccountType.SmartAccount:
      return "contract";
    case AccountType.PostEip7702EOA:
      return "regular";
    case AccountType.EOA:
      return nonce > 0 ? "regular" : "unverified";
  }
}

export async function detectWalletType(address: string, chainId: number): Promise<WalletType> {
  if (getProvenWalletType(address) === "unverified") {
    const walletTypeRequest = readWalletType(address, chainId).then((walletType) => {
      if (walletType !== "unverified") {
        PROVEN_WALLET_TYPES.set(getAddress(address), walletType);
      }
    });

    await withFallback(walletTypeRequest, undefined, WALLET_TYPE_READ_TIMEOUT_MS);
  }

  return getProvenWalletType(address);
}

export async function verifyWalletTypeBySignature(account: Address): Promise<void> {
  const client = await getConnectorClient(getWagmiConfig(), { account, assertChainId: false });
  const signature = await signMessage(client, { message: WALLET_OWNERSHIP_MESSAGE });
  const recoveredAddress = await recoverMessageAddress({ message: WALLET_OWNERSHIP_MESSAGE, signature }).catch(
    () => undefined
  );
  const isRegular = recoveredAddress !== undefined && isAddressEqual(recoveredAddress, account);

  if (getProvenWalletType(account) === "unverified") {
    PROVEN_WALLET_TYPES.set(getAddress(account), isRegular ? "regular" : "contract");
  }
}
