import type { Provider } from "ethers";

import type { ContractsChainId } from "config/chains";
import { getSentSubaccountApprovalKey } from "config/localStorage";
import { readLocalStorageItem, removeLocalStorageItem, writeLocalStorageItem } from "lib/localStorage";
import { sleep } from "lib/sleep";
import type { WalletSigner } from "lib/wallets";
import { withFallback } from "lib/withFallback";
import type { SignedSubaccountApproval, Subaccount } from "sdk/utils/subaccount";

import {
  getActualApproval,
  getIsEmptySubaccountApproval,
  getIsSubaccountActionsExceeded,
  getIsSubaccountExpired,
  getSubaccountOnchainData,
} from "./utils";

const SENT_APPROVAL_WAIT_MS = 3_000;
const SENT_APPROVAL_MAX_AGE_MS = 60_000;
const SENT_APPROVAL_POLL_INTERVAL_MS = 300;
// after it a slow read goes on next to a new one, in case it hangs
const SENT_APPROVAL_READ_TIMEOUT_MS = 1_500;

type SentSubaccountApproval = { signature: string; sentAt: number };

// kept in localStorage, so the orders of other tabs see it too
function getKey({ desChainId, subaccount, subaccountRouterAddress }: SignedSubaccountApproval) {
  return getSentSubaccountApprovalKey(Number(desChainId), subaccount, subaccountRouterAddress);
}

function readSentApproval(approval: SignedSubaccountApproval) {
  return readLocalStorageItem<SentSubaccountApproval>(getKey(approval), { deserializer: JSON.parse });
}

function writeSentApproval(approval: SignedSubaccountApproval, sent: SentSubaccountApproval) {
  writeLocalStorageItem(getKey(approval), sent, { serializer: JSON.stringify });
}

/** Returns a rollback for an order that did not go out. It keeps the mark of any other order with the same approval */
export function markSubaccountApprovalSent(approval: SignedSubaccountApproval): (() => void) | undefined {
  if (getIsEmptySubaccountApproval(approval)) {
    return undefined;
  }

  const previous = readSentApproval(approval);
  const sentAt = Date.now();
  writeSentApproval(approval, { signature: approval.signature, sentAt });

  return () => {
    if (readSentApproval(approval)?.sentAt !== sentAt) {
      return;
    }

    if (previous) {
      writeSentApproval(approval, previous);
    } else {
      removeLocalStorageItem(getKey(approval));
    }
  };
}

/**
 * An approval works once. When another order has already taken it, waits until it is applied on chain and returns the
 * subaccount without it. After the timeout the approval stays: that other order may never land
 */
export async function waitForSentSubaccountApproval({
  chainId,
  signer,
  provider,
  subaccount,
  requiredActions,
}: {
  chainId: ContractsChainId;
  signer: WalletSigner;
  provider: Provider;
  subaccount: Subaccount;
  requiredActions: number;
}): Promise<Subaccount> {
  const { address, signedApproval } = subaccount;

  if (getIsEmptySubaccountApproval(signedApproval)) {
    return subaccount;
  }

  const deadline = Date.now() + SENT_APPROVAL_WAIT_MS;
  let landed: Subaccount | undefined;

  const readOnchainData = async () => {
    const onchainData = await getSubaccountOnchainData({ chainId, signer, provider, subaccountAddress: address });
    const actualApproval = getActualApproval({ chainId, address, signedApproval, onchainData });

    if (onchainData.active && getIsEmptySubaccountApproval(actualApproval)) {
      landed = { ...subaccount, onchainData, signedApproval: actualApproval };
    }

    return onchainData;
  };

  for (;;) {
    const sent = readSentApproval(signedApproval);

    if (sent?.signature !== signedApproval.signature) {
      return subaccount;
    }

    const onchainData = await withFallback(
      readOnchainData(),
      undefined,
      Math.min(SENT_APPROVAL_READ_TIMEOUT_MS, deadline - Date.now())
    );

    if (landed) {
      // with a used up session the order fails either way; its approval leads to the toast that refreshes the session
      return getIsSubaccountExpired(landed) || getIsSubaccountActionsExceeded(landed, requiredActions)
        ? subaccount
        : landed;
    }

    // an order sent that long ago is lost: one successful read is enough
    const isLost = onchainData && Date.now() - sent.sentAt >= SENT_APPROVAL_MAX_AGE_MS;

    if (isLost || Date.now() >= deadline) {
      return subaccount;
    }

    await sleep(Math.min(SENT_APPROVAL_POLL_INTERVAL_MS, deadline - Date.now()));
  }
}
