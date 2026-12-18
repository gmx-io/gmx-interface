import { t, Trans } from "@lingui/macro";
import { type ReactNode, useCallback, useState } from "react";
import useSWR from "swr";

import { getChainName, type AnyChainId } from "config/chains";
import { useChainId } from "lib/chains";
import { type ErrorLike, parseError } from "lib/errors";
import { helperToast } from "lib/helperToast";
import useWallet from "lib/wallets/useWallet";
import { detectWalletType, verifyWalletTypeBySignature, type WalletType } from "lib/wallets/walletType";

export function useCrossChainDepositWalletError(
  srcChainId: AnyChainId | undefined
): { text: string; disabled: boolean; onClick?: () => void; errorDescription?: ReactNode } | undefined {
  const { chainId } = useChainId();
  const { account } = useWallet();
  const [verifyingAccount, setVerifyingAccount] = useState<string | undefined>();

  const { data: walletType, mutate } = useSWR<WalletType>(
    account && srcChainId !== undefined ? [account, srcChainId, "walletType"] : null,
    { fetcher: () => detectWalletType(account!, srcChainId!) }
  );

  const verifyWallet = useCallback(async () => {
    setVerifyingAccount(account);

    try {
      await verifyWalletTypeBySignature(account!);
      await mutate();
    } catch (error) {
      if (!parseError(error as ErrorLike)?.isUserRejectedError) {
        helperToast.error(t`Wallet verification failed`);
      }
    } finally {
      setVerifyingAccount(undefined);
    }
  }, [account, mutate]);

  if (srcChainId === undefined || walletType === "regular") {
    return undefined;
  }

  if (walletType === undefined) {
    return { text: t`Loading...`, disabled: true };
  }

  const chainName = getChainName(chainId);

  if (walletType === "contract") {
    return {
      text: t`Paused for smart wallets`,
      disabled: true,
      errorDescription: (
        <Trans>
          Funds from other networks are first credited to your address on {chainName}. GMX can't verify that you control
          this smart wallet there, so this action is paused. Use funds on {chainName} or a different wallet.
        </Trans>
      ),
    };
  }

  if (verifyingAccount !== undefined && verifyingAccount === account) {
    return { text: t`Signing...`, disabled: true };
  }

  return {
    text: t`Verify wallet`,
    disabled: false,
    onClick: verifyWallet,
    errorDescription: (
      <Trans>
        Funds from other networks are first credited to your address on {chainName}. Sign a free message to confirm that
        you control it there.
      </Trans>
    ),
  };
}
