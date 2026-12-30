import { Trans } from "@lingui/macro";
import { toast } from "react-toastify";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import type { SolanaTransferRecord } from "domain/solana/transfers/types";
import { getSolanaInsufficientSolMessage } from "domain/solana/transfers/validation";
import { shortenAddressOrEns } from "lib/wallets";
import { formatTokenAmount } from "sdk/utils/numbers";

import ExternalLink from "components/ExternalLink/ExternalLink";
import { StatusNotification } from "components/StatusNotification/StatusNotification";
import TokenIcon from "components/TokenIcon/TokenIcon";
import { TransactionStatus, type TransactionStatusType } from "components/TransactionStatus/TransactionStatus";

// Same shape as the EVM wallet send toast: the send view closes and this keeps reporting the transfer.
const TERMINAL_AUTO_CLOSE_MS = 7_000;

type SolanaTransferToastRecord = Pick<
  SolanaTransferRecord,
  "signature" | "status" | "failure" | "amount" | "tokenSymbol" | "tokenDecimals" | "isDelayed"
>;

const toastId = (signature: string) => `solana-transfer:${signature}`;

function getStatusType(status: SolanaTransferRecord["status"]): TransactionStatusType {
  if (status === "confirmed") return "success";
  if (status === "failed" || status === "expired") return "error";
  return "loading";
}

function getStatusText(record: SolanaTransferToastRecord) {
  if (record.status === "confirmed") return <Trans>Transfer confirmed</Trans>;
  if (record.status === "failed") {
    return record.failure === "insufficient-sol" ? getSolanaInsufficientSolMessage() : <Trans>Transfer failed</Trans>;
  }
  if (record.status === "expired") return <Trans>Transfer expired before it was processed. No funds were sent</Trans>;
  if (record.isDelayed) return <Trans>Submitted, confirmation is taking longer than usual</Trans>;
  return <Trans>Transfer submitted</Trans>;
}

function SolanaTransferToastContent({ record }: { record: SolanaTransferToastRecord }) {
  const signature = record.signature;
  const scanUrl = signature ? `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${signature}` : undefined;

  return (
    <StatusNotification
      title={
        <div className="flex items-center gap-4">
          <TokenIcon symbol={record.tokenSymbol} displaySize={16} className="size-16" />
          <Trans>Sending {formatTokenAmount(record.amount, record.tokenDecimals, record.tokenSymbol)} on Solana</Trans>
        </div>
      }
    >
      <TransactionStatus status={getStatusType(record.status)} text={getStatusText(record)} />
      {signature && (
        <div className="text-body-small flex items-center justify-between gap-8 py-2">
          <span className="text-typography-secondary">{shortenAddressOrEns(signature, 13)}</span>
          <ExternalLink href={scanUrl!}>
            <Trans>View</Trans>
          </ExternalLink>
        </div>
      )}
    </StatusNotification>
  );
}

function renderRecord(record: SolanaTransferToastRecord) {
  return <SolanaTransferToastContent record={record} />;
}

export function showSolanaTransferToast(record: SolanaTransferToastRecord) {
  if (!record.signature) return;
  toast(renderRecord(record), { toastId: toastId(record.signature), type: "info", autoClose: false });
}

export function updateSolanaTransferToast(record: SolanaTransferToastRecord) {
  if (!record.signature) return;
  const id = toastId(record.signature);
  if (!toast.isActive(id)) return;

  const isFailed = record.status === "failed" || record.status === "expired";
  const isTerminal = record.status === "confirmed" || isFailed;
  toast.update(id, {
    render: renderRecord(record),
    // Only a landed transfer turns green; a delayed one stays informational while its status is shown below.
    type: isFailed ? "error" : record.status === "confirmed" ? "success" : "info",
    autoClose: isTerminal ? TERMINAL_AUTO_CLOSE_MS : false,
  });
}

export function syncSolanaTransferToast(record: SolanaTransferToastRecord) {
  if (!record.signature) return;
  if (toast.isActive(toastId(record.signature))) {
    updateSolanaTransferToast(record);
  } else if (record.status === "submitted") {
    showSolanaTransferToast(record);
  }
}
