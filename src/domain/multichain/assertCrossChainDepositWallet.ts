import { isAddressEqual, type Address } from "viem";

import type { ISigner } from "lib/transactions/iSigner";
import type { WalletSigner } from "lib/wallets";
import { getProvenWalletType } from "lib/wallets/walletType";

export function assertCrossChainDepositWallet(signer: WalletSigner | ISigner, account: string) {
  if (!isAddressEqual(signer.address as Address, account as Address)) {
    throw new Error("The connected wallet differs from the account of the cross-chain deposit");
  }

  if (getProvenWalletType(account) !== "regular") {
    throw new Error("A cross-chain deposit needs a verified regular wallet");
  }
}
