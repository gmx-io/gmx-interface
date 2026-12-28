import { createContext, PropsWithChildren, useContext, useEffect, useMemo, useRef } from "react";

import {
  type NetworkId,
  DEFAULT_SETTLEMENT_CHAIN_ID,
  DEFAULT_SETTLEMENT_CHAIN_ID_MAP,
  SOLANA_NETWORK_ID,
} from "config/chains";
import { isSourceChain } from "config/multichain";
import { useGmxAccountSelector, useGmxAccountSettlementChainId } from "context/GmxAccountContext/hooks";
import { selectGmxAccountSetModalOpen } from "context/GmxAccountContext/selectors";
import { useChainIdSearchParam } from "domain/multichain/useChainIdSearchParam";
import { useEmptyGmxAccounts } from "domain/multichain/useEmptyGmxAccounts";
import { useChainIdImpl } from "lib/chains/useChainIdImpl";
import { syncEvmRpcTracking } from "lib/rpc/useRpcUrls";
import { useLatestValueRef } from "lib/useLatestValueRef";
import { AVALANCHE, ContractsChainId, SourceChainId } from "sdk/configs/chains";

type ChainContext = {
  chainId: ContractsChainId;
  networkId: NetworkId;
  /**
   * Guaranteed to be related to the settlement chain in `chainId`
   */
  srcChainId: SourceChainId | undefined;
  isConnectedToChainId: boolean | undefined;
  /**
   * Stays current for a transaction that outlives its component: a new `networkId` remounts everything below the app's key
   */
  latestNetworkRef: { readonly current: Pick<ChainContext, "networkId" | "srcChainId"> };
};

const initialChainId: ContractsChainId = DEFAULT_SETTLEMENT_CHAIN_ID;
const realChainId = window.ethereum?.chainId ? parseInt(window.ethereum?.chainId) : initialChainId;

const initialNetwork: Pick<ChainContext, "networkId" | "srcChainId"> = {
  networkId: initialChainId,
  srcChainId: isSourceChain(realChainId, initialChainId) ? realChainId : undefined,
};

const context = createContext<ChainContext>({
  chainId: initialChainId,
  ...initialNetwork,
  isConnectedToChainId: false,
  latestNetworkRef: { current: initialNetwork },
});

export function ChainContextProvider({ children }: PropsWithChildren) {
  const [gmxAccountSettlementChainId, setGmxAccountSettlementChainId] = useGmxAccountSettlementChainId();
  const setGmxAccountModalOpen = useGmxAccountSelector(selectGmxAccountSetModalOpen);

  const { chainId, srcChainId, isConnectedToChainId, isSolanaNetworkSelected } =
    useChainIdImpl(gmxAccountSettlementChainId);
  const networkId: NetworkId = isSolanaNetworkSelected ? SOLANA_NETWORK_ID : chainId;

  useEffect(() => {
    syncEvmRpcTracking();
  }, [isSolanaNetworkSelected]);

  // GmxAccountModal remounts with EvmProviders, so it never sees this change. The modal state lives above that swap.
  const prevIsSolanaSelectedRef = useRef(isSolanaNetworkSelected);
  useEffect(() => {
    if (prevIsSolanaSelectedRef.current === isSolanaNetworkSelected) {
      return;
    }
    prevIsSolanaSelectedRef.current = isSolanaNetworkSelected;
    setGmxAccountModalOpen(false);
  }, [isSolanaNetworkSelected, setGmxAccountModalOpen]);

  useChainIdSearchParam({
    settlementChainId: gmxAccountSettlementChainId,
    setSettlementChainId: setGmxAccountSettlementChainId,
  });

  const { emptyGmxAccounts } = useEmptyGmxAccounts(isSolanaNetworkSelected ? undefined : [AVALANCHE]);
  const isAvalancheEmpty = emptyGmxAccounts?.[AVALANCHE] === true;

  useEffect(() => {
    if (gmxAccountSettlementChainId === AVALANCHE && isAvalancheEmpty && srcChainId !== undefined) {
      const fallbackSettlementChainId = DEFAULT_SETTLEMENT_CHAIN_ID_MAP[srcChainId] ?? DEFAULT_SETTLEMENT_CHAIN_ID;
      if (fallbackSettlementChainId !== gmxAccountSettlementChainId) {
        setGmxAccountSettlementChainId(fallbackSettlementChainId);
      }
    }
  }, [gmxAccountSettlementChainId, isAvalancheEmpty, srcChainId, setGmxAccountSettlementChainId]);

  const latestNetworkRef = useLatestValueRef({ networkId, srcChainId });

  const value = useMemo(
    () => ({
      chainId,
      networkId,
      srcChainId,
      isConnectedToChainId,
      latestNetworkRef,
    }),
    [chainId, networkId, srcChainId, isConnectedToChainId, latestNetworkRef]
  );

  return <context.Provider value={value}>{children}</context.Provider>;
}

export const useChainContext = () => useContext(context);
