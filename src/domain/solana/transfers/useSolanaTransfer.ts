import { t } from "@lingui/macro";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { useChainId } from "lib/chains";
import { TransactionCancelledError } from "lib/errors/transactionCancelledError";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";
import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { solanaTransferStore, subscribeSolanaTransfers } from "./solanaTransferStore";
import { updateSolanaTransferToast } from "./solanaTransferToast";
import { trackSolanaTransfer } from "./solanaTransferTracker";
import type { SolanaTransferQuote, SolanaTransferRecord, SolanaTransferToken } from "./types";
import { isValidSolanaAddress } from "./validation";

const QUOTE_REFRESH_MS = 15_000;

// Wallets refuse a declined prompt with their own error; the form treats it like EVM's cancelled send.
function isSolanaWalletRejection(error: unknown) {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return message.includes("reject") || message.includes("cancel") || (error as { code?: number }).code === 4001;
}

export function useSolanaTransferStatus(owner: string | undefined) {
  const record = useSyncExternalStore(
    subscribeSolanaTransfers,
    useCallback(() => (owner ? solanaTransferStore.get(owner) : undefined), [owner])
  );

  useEffect(() => {
    if (record && record.status === "submitted") trackSolanaTransfer(record);
  }, [record]);

  return record;
}

/** Fee and rent for exactly these inputs; the key changes with every input, so a stale quote never shows. */
export function useSolanaTransferQuote({
  owner,
  recipient,
  token,
  amount,
}: {
  owner: string | undefined;
  recipient: string;
  token: SolanaTransferToken | undefined;
  amount: bigint | undefined;
}): { quote: SolanaTransferQuote | undefined; isLoading: boolean; error: Error | undefined } {
  const key =
    getIsSolanaNetworkEnabled() &&
    owner &&
    token &&
    amount !== undefined &&
    amount > 0n &&
    isValidSolanaAddress(recipient) &&
    recipient !== owner
      ? ([
          "solanaTransferQuote",
          owner,
          recipient,
          token.address,
          token.decimals,
          token.isNative,
          token.tokenProgram,
          amount.toString(),
        ] as const)
      : null;

  const { data, error, isLoading } = useSWR<SolanaTransferQuote, Error>(
    key,
    async () => {
      const { prepareSolanaTransfer } = await import("lib/solana/transfer");
      // A short SOL balance must not fail the quote: the form shows the fee and the rent from it and blocks Send.
      const plan = await prepareSolanaTransfer({
        owner: owner!,
        recipient,
        token: token!,
        amount: amount!,
        allowInsufficientSol: true,
      });
      return {
        networkFee: plan.networkFee,
        rentLamports: plan.rentLamports,
        createsTokenAccount: plan.createsTokenAccount,
      };
    },
    // A failed quote retries at the refresh cadence, so one RPC error does not block Send until an input changes.
    {
      keepPreviousData: false,
      refreshInterval: QUOTE_REFRESH_MS,
      onErrorRetry: retryAtRefreshCadence,
      dedupingInterval: 1_000,
    }
  );

  return { quote: key ? data : undefined, isLoading: Boolean(key) && isLoading, error: key ? error : undefined };
}

export function useSolanaTransferSender() {
  const wallet = useSolanaWalletSession();
  const { networkId } = useChainId();
  const current = useRef({ wallet, networkId });
  current.current = { wallet, networkId };
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [isSending, setIsSending] = useState(false);

  const send = useCallback(
    async ({
      recipient,
      token,
      amount,
    }: {
      recipient: string;
      token: SolanaTransferToken;
      amount: bigint;
    }): Promise<SolanaTransferRecord> => {
      const owner = current.current.wallet.address;
      const signTransaction = current.current.wallet.signTransaction;
      // The session token changes with the owner or the network, so a switch away and back still ends this send.
      const session = solanaActiveSession.getSession();
      if (
        !getIsSolanaNetworkEnabled() ||
        !isSolanaNetwork(current.current.networkId) ||
        !owner ||
        !signTransaction ||
        session?.owner !== owner
      ) {
        throw new Error(t`Connect a Solana wallet before sending`);
      }
      if (inFlight.current) throw new Error(t`A transfer is already being sent`);
      if (solanaTransferStore.getPending(owner)) {
        throw new Error(t`The previous transfer is not yet confirmed`);
      }

      inFlight.current = true;
      setIsSending(true);
      solanaTransferStore.begin(owner, {
        recipient,
        tokenAddress: token.address,
        tokenSymbol: token.symbol,
        tokenDecimals: token.decimals,
        amount,
      });

      let lastValidBlockHeight: bigint | undefined;
      const toSubmittedRecord = (signature: string, validUntil: bigint): SolanaTransferRecord => ({
        owner,
        status: "submitted",
        signature,
        recipient,
        tokenAddress: token.address,
        tokenSymbol: token.symbol,
        tokenDecimals: token.decimals,
        amount,
        lastValidBlockHeight: validUntil,
        submittedAt: Date.now(),
        isDelayed: false,
      });
      try {
        const { prepareSolanaTransfer, sendSolanaTransfer } = await import("lib/solana/transfer");
        // The plan carries exactly the recipient, token and amount the form shows; unchanged while signing.
        const plan = await prepareSolanaTransfer({
          owner,
          recipient,
          token: {
            address: token.address,
            decimals: token.decimals,
            isNative: token.isNative,
            tokenProgram: token.tokenProgram,
          },
          amount,
        });
        lastValidBlockHeight = plan.lastValidBlockHeight;
        const { signature } = await sendSolanaTransfer({
          plan,
          getWalletAddress: () => (solanaActiveSession.getIsCurrent(session) ? owner : undefined),
          signTransaction: async (bytes) => {
            // A closed form never prompts the wallet for the transfer it showed.
            if (!mounted.current) throw new Error(t`The send form was closed before signing`);
            if (!solanaActiveSession.getIsCurrent(session)) {
              throw new Error(t`Connected Solana wallet changed`);
            }
            try {
              return await signTransaction(bytes);
            } catch (error) {
              // A declined prompt is a cancellation, not a failed transfer.
              if (isSolanaWalletRejection(error)) throw new TransactionCancelledError();
              throw error;
            }
          },
          // The signed bytes keep being resent until the tracker resolves this transfer.
          isPending: () => solanaTransferStore.get(owner)?.status === "submitted",
          // Stored before the broadcast: a reload while it is in flight keeps the pending lock and its tracking.
          onBeforeBroadcast: (signature) =>
            solanaTransferStore.submitted(owner, toSubmittedRecord(signature, plan.lastValidBlockHeight)),
        });

        const record = toSubmittedRecord(signature, plan.lastValidBlockHeight);
        solanaTransferStore.submitted(owner, record);
        trackSolanaTransfer(record);
        return record;
      } catch (error) {
        const signature =
          error instanceof Error && "signature" in error ? (error.signature as string | undefined) : undefined;
        if (signature && lastValidBlockHeight !== undefined) {
          // A broadcast that failed after signing may still land; keep tracking it instead of allowing a retry.
          const record = toSubmittedRecord(signature, lastValidBlockHeight);
          solanaTransferStore.submitted(owner, record);
          trackSolanaTransfer(record);
        } else {
          // Nothing was broadcast, or the RPC rejected it in preflight: this also clears a record stored before it.
          solanaTransferStore.resolve(owner, { status: "failed" });
          // The stored record may already have opened a toast; close it as failed.
          const resolved = solanaTransferStore.get(owner);
          if (resolved) updateSolanaTransferToast(resolved);
        }
        throw error;
      } finally {
        inFlight.current = false;
        if (mounted.current) setIsSending(false);
      }
    },
    []
  );

  return { send, isSending };
}
