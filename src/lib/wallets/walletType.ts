import { getConnectorClient } from "@wagmi/core";
import {
  compactSignatureToSignature,
  getAddress,
  isAddressEqual,
  isHex,
  parseCompactSignature,
  recoverMessageAddress,
  size,
  type Address,
} from "viem";
import { signMessage } from "viem/actions";

import { AccountType, getAccountTypeByBytecode } from "./useAccountType";
import { getPublicClientWithRpc, getWagmiConfig } from "./walletConfig";

export type WalletType = "regular" | "contract" | "unverified";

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
    const walletType = await readWalletType(address, chainId).catch(() => "unverified" as const);
    if (walletType !== "unverified") {
      PROVEN_WALLET_TYPES.set(getAddress(address), walletType);
    }
  }

  return getProvenWalletType(address);
}

// Empty code permits an attempt. Only a checked order signature establishes the signer for submission.
export async function canUseExternalOrderSwapSigner(
  address: string,
  settlementChain: number,
  sourceChain?: number
): Promise<boolean> {
  if (getProvenWalletType(address) === "contract") return false;

  const chains =
    sourceChain !== undefined && sourceChain !== settlementChain ? [settlementChain, sourceChain] : [settlementChain];

  try {
    const account = getAddress(address);
    const supported = await Promise.all(
      chains.map(async (chainId) => {
        const code = await getPublicClientWithRpc(chainId).request({
          method: "eth_getCode",
          params: [account, "latest"],
        });
        return code === "0x" || (isHex(code) && getAccountTypeByBytecode(code) === AccountType.PostEip7702EOA);
      })
    );
    return supported.every(Boolean);
  } catch {
    return false;
  }
}

export async function verifyWalletTypeBySignature(account: Address): Promise<void> {
  const client = await getConnectorClient(getWagmiConfig(), { account, assertChainId: false });
  const signature = await signMessage(client, { message: WALLET_OWNERSHIP_MESSAGE });
  const length = size(signature);
  const isCompact = length === 64;
  const isEoaSignature = length === 65 || isCompact;

  if (isEoaSignature) {
    const recoveredAddress = await recoverMessageAddress({
      message: WALLET_OWNERSHIP_MESSAGE,
      signature: isCompact ? compactSignatureToSignature(parseCompactSignature(signature)) : signature,
    });

    if (!isAddressEqual(recoveredAddress, account)) {
      throw new Error("Wallet signature does not match the account");
    }
  }

  if (getProvenWalletType(account) === "unverified") {
    PROVEN_WALLET_TYPES.set(getAddress(account), isEoaSignature ? "regular" : "contract");
  }
}
