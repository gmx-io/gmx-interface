import { isSolanaNetwork, SOLANA_NETWORK_ID, type ContractsChainId } from "config/chains";
import { CHAIN_ID_TO_NETWORK_ICON } from "config/icons";
import { getNetworkFeeSourceLabel, type NetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { TokenBalanceType } from "domain/tokens";
import { useChainId } from "lib/chains";

import gmxRoundedIcon from "img/ic_gmx_rounded.svg";

function getNetworkFeeSourceIconSrc(source: NetworkFeeSource, chainId: ContractsChainId): string {
  switch (source.balanceType) {
    case TokenBalanceType.GmxAccount:
      return gmxRoundedIcon;
    case TokenBalanceType.Wallet:
      return CHAIN_ID_TO_NETWORK_ICON[chainId];
    case TokenBalanceType.SourceChain:
      return CHAIN_ID_TO_NETWORK_ICON[source.chainId];
  }
}

export function NetworkFeeSourceIcon({
  source,
  isDecorative = false,
}: {
  source: NetworkFeeSource;
  isDecorative?: boolean;
}) {
  const { chainId, networkId } = useChainId();
  // On Solana the settlement chainId stays an EVM chain; the wallet pays fees on Solana.
  const src =
    isSolanaNetwork(networkId) && source.balanceType === TokenBalanceType.Wallet
      ? CHAIN_ID_TO_NETWORK_ICON[SOLANA_NETWORK_ID]
      : getNetworkFeeSourceIconSrc(source, chainId);

  return <img src={src} alt={isDecorative ? "" : getNetworkFeeSourceLabel(source)} className="size-16 shrink-0" />;
}
