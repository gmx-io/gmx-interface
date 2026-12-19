import { lazy, memo, Suspense, useEffect } from "react";
import { useAccount } from "wagmi";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { useGmxAccountModalOpen } from "context/GmxAccountContext/hooks";
import {
  subscribeSolanaTransferNotifications,
  trackSolanaTransfer,
} from "domain/solana/transfers/solanaTransferTracker";
import { useSolanaPendingTransfers, useSolanaTransferStatus } from "domain/solana/transfers/useSolanaTransfer";
import { useChainId } from "lib/chains";
import { useBreakpoints } from "lib/useBreakpoints";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { GmxAccountModalDesktop } from "./GmxAccountModalDesktop";
import { GmxAccountModalMobile } from "./GmxAccountModalMobile";
import { syncSolanaTransferToast } from "./SolanaTransferToast";

const GmsolWalletAssetsProvider = lazy(() => import("domain/gmsol/GmsolWalletAssetsProvider"));

/** Resumes tracking and handles transfer toasts by signature in one place, even when the modal is closed. */
function SolanaTransferTracker({ owner }: { owner: string }) {
  const pendingRecords = useSolanaPendingTransfers(owner);
  const record = useSolanaTransferStatus(owner);

  useEffect(() => subscribeSolanaTransferNotifications(syncSolanaTransferToast), []);

  useEffect(() => {
    for (const pending of pendingRecords) {
      trackSolanaTransfer(pending);
    }
  }, [pendingRecords]);

  useEffect(() => {
    if (!record?.signature || record.status === "submitted") return;
    syncSolanaTransferToast(record);
  }, [record]);

  return null;
}

export const GmxAccountModal = memo(function GmxAccountModal() {
  const { address: evmAccount } = useAccount();
  const { networkId } = useChainId();
  const solanaWallet = useSolanaWalletSession();
  const isSolanaSelected = isSolanaNetwork(networkId);
  const account = isSolanaSelected ? solanaWallet.address : evmAccount;
  const { isMobile } = useBreakpoints();
  const [modalState, setModalState] = useGmxAccountModalOpen();

  const isOpen = modalState !== false;

  useEffect(() => {
    if (!account && isOpen) {
      setModalState(false);
    }
  }, [account, isOpen, setModalState]);

  if (!account) {
    return null;
  }

  const modal = isMobile ? <GmxAccountModalMobile account={account} /> : <GmxAccountModalDesktop account={account} />;
  const isSolanaActive = isSolanaSelected && getIsSolanaNetworkEnabled();
  const transferTracker = isSolanaActive ? <SolanaTransferTracker owner={account} /> : null;

  if (isSolanaActive && isOpen) {
    return (
      <>
        {transferTracker}
        <Suspense fallback={modal}>
          <GmsolWalletAssetsProvider owner={account}>{modal}</GmsolWalletAssetsProvider>
        </Suspense>
      </>
    );
  }

  return (
    <>
      {transferTracker}
      {modal}
    </>
  );
});
