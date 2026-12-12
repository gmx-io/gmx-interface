import { t, Trans } from "@lingui/macro";
import { useCopyToClipboard } from "react-use";

import { helperToast } from "lib/helperToast";
import { shortenAddress } from "lib/legacy";

import CopyIcon from "img/ic_copy_stroke.svg?react";
import WalletIcon from "img/ic_wallet.svg?react";
import wrappedLogo from "img/wrapped/wrapped_logo.svg";

import { WrappedCaption, WrappedLead, WrappedPillButton, WrappedTag, WrappedValue } from "./WrappedPrimitives";
import { WrappedShell } from "./WrappedShell";

function ScreenLayout({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-24 px-24 text-center">
        {children}
      </div>
      <div className="flex min-h-[84px] items-center justify-center px-16 pb-24 pt-12">{footer}</div>
    </>
  );
}

function WalletChip({ address }: { address: string }) {
  return (
    <WrappedTag className="text-14">
      <Trans>Wallet {shortenAddress(address, 13)}</Trans>
    </WrappedTag>
  );
}

export function WrappedIntroScreen({
  year,
  address,
  onStart,
  onConnect,
  onClose,
}: {
  year: number;
  address: string | undefined;
  onStart: () => void;
  onConnect: () => void;
  onClose: () => void;
}) {
  return (
    <WrappedShell year={year} onClose={onClose}>
      <ScreenLayout
        footer={
          address ? (
            <WrappedPillButton onClick={onStart}>
              <Trans>Start</Trans>
            </WrappedPillButton>
          ) : (
            <WrappedPillButton variant="primary" icon={<WalletIcon className="size-20" />} onClick={onConnect}>
              <Trans>Connect wallet</Trans>
            </WrappedPillButton>
          )
        }
      >
        <img src={wrappedLogo} alt="GMX" width={144} height={40} />
        <WrappedValue size="medium">
          {address ? <Trans>Your {year}</Trans> : <Trans>Your {year} on GMX</Trans>}
        </WrappedValue>
        <WrappedCaption>
          <Trans>A look back at your trading year, with a few guesses along the way</Trans>
        </WrappedCaption>
        {address && <WalletChip address={address} />}
      </ScreenLayout>
    </WrappedShell>
  );
}

export function WrappedLoadingScreen({ year, onClose }: { year: number; onClose: () => void }) {
  return (
    <WrappedShell year={year} onClose={onClose}>
      <ScreenLayout>
        <div role="status" aria-label={t`Loading`} className="flex w-full flex-col items-center gap-16">
          <div className="h-36 w-3/4 animate-pulse rounded-12 bg-[#fafafa1f]" />
          <div className="h-80 w-2/3 animate-pulse rounded-16 bg-[#fafafa26]" />
          <div className="h-16 w-1/2 animate-pulse rounded-8 bg-[#fafafa1f]" />
        </div>
      </ScreenLayout>
    </WrappedShell>
  );
}

export function WrappedErrorScreen({
  year,
  isRetrying,
  onRetry,
  onClose,
}: {
  year: number;
  isRetrying: boolean;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <WrappedShell year={year} backgroundIndex={2} onClose={onClose}>
      <ScreenLayout
        footer={
          <WrappedPillButton onClick={onRetry} disabled={isRetrying}>
            <Trans>Try again</Trans>
          </WrappedPillButton>
        }
      >
        <WrappedTag>
          <Trans>Wrapped {year}</Trans>
        </WrappedTag>
        <WrappedLead>
          <Trans>Your year didn't load</Trans>
        </WrappedLead>
        <WrappedCaption>
          <Trans>Check your connection and try again</Trans>
        </WrappedCaption>
      </ScreenLayout>
    </WrappedShell>
  );
}

export function WrappedNoTradesScreen({
  year,
  address,
  referralCode,
  onStartTrading,
  onClose,
}: {
  year: number;
  address: string;
  referralCode: string | undefined;
  onStartTrading: () => void;
  onClose: () => void;
}) {
  const [, copyToClipboard] = useCopyToClipboard();

  return (
    <WrappedShell year={year} backgroundIndex={1} onClose={onClose}>
      <ScreenLayout
        footer={
          <WrappedPillButton variant="primary" onClick={onStartTrading}>
            <Trans>Start trading</Trans>
          </WrappedPillButton>
        }
      >
        <WrappedTag>
          <Trans>Wrapped {year}</Trans>
        </WrappedTag>
        <WrappedLead>
          <Trans>No GMX trades in {year}</Trans>
        </WrappedLead>
        {referralCode && (
          <>
            <WrappedCaption>
              <Trans>Start {year + 1} with a fee discount: use this referral code</Trans>
            </WrappedCaption>
            <div className="flex w-full items-center justify-between rounded-16 border border-[#fafafa3d] bg-[#fafafa14] px-16 py-12 text-left">
              <div className="flex flex-col">
                <span className="text-11 font-medium uppercase tracking-[0.08em] text-[#fafafab3]">
                  <Trans>Referral code</Trans>
                </span>
                <span className="text-24 font-medium text-[#fafafa]">{referralCode}</span>
              </div>
              <button
                type="button"
                aria-label={t`Copy referral code`}
                onClick={() => {
                  copyToClipboard(referralCode);
                  helperToast.success(t`Referral code copied to clipboard`);
                }}
                className="flex size-40 items-center justify-center rounded-full bg-[#fafafa1a] text-[#fafafa] hover:bg-[#fafafa33]"
              >
                <CopyIcon className="size-20" />
              </button>
            </div>
          </>
        )}
        <WalletChip address={address} />
      </ScreenLayout>
    </WrappedShell>
  );
}
