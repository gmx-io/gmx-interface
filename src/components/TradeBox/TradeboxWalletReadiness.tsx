import type { ReactNode } from "react";
import { useAccount } from "wagmi";

import { getNetworkFeatures } from "config/features";
import type { TokenChainData } from "domain/multichain/types";
import { useGmxAccountShowDepositButton } from "domain/multichain/useGmxAccountShowDepositButton";
import type { ValidationResult } from "domain/synthetics/trade/utils/validation";
import { useChainId } from "lib/chains";
import { useMultipleWalletExtensionsChainError } from "lib/chains/getMultipleWalletExtensionsChainError";
import { EMPTY_ARRAY } from "lib/objects";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";

import { useMultichainTokens } from "components/GmxAccountModal/hooks";

export type TradeboxWalletState = {
  isWalletInitializing: boolean;
  isWalletConnected: boolean;
  shouldShowDepositButton: boolean;
  multipleWalletExtensionsChainError: ValidationResult | undefined;
  multichainTokens: TokenChainData[];
};

type Props = { children: (state: TradeboxWalletState) => ReactNode };

const NO_ACCOUNT_WALLET: TradeboxWalletState = {
  isWalletInitializing: false,
  isWalletConnected: false,
  shouldShowDepositButton: false,
  multipleWalletExtensionsChainError: undefined,
  multichainTokens: EMPTY_ARRAY,
};

// These hooks open EVM wallet/session and source-chain balance subscriptions. A Solana owner is not an EVM address.
export function TradeboxWalletReadiness({ children }: Props) {
  const { networkId } = useChainId();
  return getNetworkFeatures(networkId).gmxAccount ? (
    <AccountWalletReadiness>{children}</AccountWalletReadiness>
  ) : (
    <>{children(NO_ACCOUNT_WALLET)}</>
  );
}

function AccountWalletReadiness({ children }: Props) {
  const { isConnected } = useAccount();
  const isWalletInitializing = useIsWalletInitializing();
  const multipleWalletExtensionsChainError = useMultipleWalletExtensionsChainError();
  const { shouldShowDepositButton } = useGmxAccountShowDepositButton();
  const { tokenChainDataArray: multichainTokens } = useMultichainTokens();
  return (
    <>
      {children({
        isWalletConnected: isConnected,
        isWalletInitializing,
        shouldShowDepositButton,
        multipleWalletExtensionsChainError,
        multichainTokens,
      })}
    </>
  );
}
