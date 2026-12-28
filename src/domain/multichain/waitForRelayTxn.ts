import { t } from "@lingui/macro";

import { extractRelayTaskError } from "context/SyntheticsEvents/utils";
import type { ExpressTxnResult } from "lib/transactions";
import type { TransactionWaiterResult } from "lib/transactions/types";

/** The relay accepted the transaction but didn't say how it ended, so it may still land. */
export class RelayOutcomeUnknownError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "RelayOutcomeUnknownError";
  }
}

export function getRelayOutcomeUnknownMessage() {
  return t`Transaction status unknown. Check your balance before retrying.`;
}

export async function waitForRelayTxn({ wait }: Pick<ExpressTxnResult, "wait">): Promise<TransactionWaiterResult> {
  try {
    return await wait();
  } catch (error) {
    throw new RelayOutcomeUnknownError(error);
  }
}

/** Also rejects when the relay refused the transaction, with the reason it gave. */
export async function waitForRelayTxnSuccess(txn: Pick<ExpressTxnResult, "wait">): Promise<void> {
  const txResult = await waitForRelayTxn(txn);

  if (txResult.status === "failed") {
    throw txResult.relayStatus ? extractRelayTaskError(txResult.relayStatus) : new Error("Relay transaction failed");
  }
}
