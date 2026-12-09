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
import { trackSolanaTransfer } from "./solanaTransferTracker";
import type { SolanaTransferQuote, SolanaTransferRecord, SolanaTransferToken } from "./types";

const QUOTE_REFRESH_MS = 15_000;

let cachedAddressValidator: ((value: string) => boolean) | undefined;
let addressValidatorPromise: Promise<(value: string) => boolean> | undefined;

function loadSolanaAddressValidator() {
  if (cachedAddressValidator) return Promise.resolve(cachedAddressValidator);
  if (!addressValidatorPromise) {
    addressValidatorPromise = import("lib/solana/address")
      .then(({ isValidSolanaAddress }) => {
        cachedAddressValidator = isValidSolanaAddress;
        return isValidSolanaAddress;
      })
      .catch((error) => {
        addressValidatorPromise = undefined;
        throw error;
      });
  }
  return addressValidatorPromise;
}

/** Loads @solana/kit's isAddress behind the lazy Solana boundary so the form and sender share one rule. */
export function useSolanaAddressValidator() {
  const [validate, setValidate] = useState<((value: string) => boolean) | undefined>(() => cachedAddressValidator);

  useEffect(() => {
    if (validate) return;
    let active = true;
    void loadSolanaAddressValidator()
      .then((fn) => {
        if (active) setValidate(() => fn);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [validate]);

  return validate;
}

// Wallets refuse a declined prompt with their own error; the form treats it like EVM's cancelled send.
function isSolanaWalletRejection(error: unknown) {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return message.includes("reject") || message.includes("cancel") || (error as { code?: number }).code === 4001;
}

const EMPTY_PENDING_RECORDS: readonly SolanaTransferRecord[] = [];

export function useSolanaTransferStatus(owner: string | undefined) {
  return useSyncExternalStore(
    subscribeSolanaTransfers,
    useCallback(() => (owner ? solanaTransferStore.get(owner) : undefined), [owner])
  );
}

export function useSolanaPendingTransfers(owner: string | undefined) {
  return useSyncExternalStore(
    subscribeSolanaTransfers,
    useCallback(() => (owner ? solanaTransferStore.getPendingRecords(owner) : EMPTY_PENDING_RECORDS), [owner])
  );
}

/**
 * Fee and rent for these inputs; the key changes with every input, so a stale quote never shows. For native
 * SOL, a valid recipient alone estimates the fee so Max can fill the amount before exact-amount verification.
 */
export function useSolanaTransferQuote({
  owner,
  recipient,
  isRecipientValid,
  token,
  amount,
}: {
  owner: string | undefined;
  recipient: string;
  isRecipientValid: boolean;
  token: SolanaTransferToken | undefined;
  amount: bigint | undefined;
}): { quote: SolanaTransferQuote | undefined; isLoading: boolean; error: Error | undefined } {
  const hasPositiveAmount = amount !== undefined && amount > 0n;
  const key =
    getIsSolanaNetworkEnabled() &&
    owner &&
    token &&
    (hasPositiveAmount || token.isNative) &&
    isRecipientValid &&
    recipient !== owner
      ? ([
          "solanaTransferQuote",
          owner,
          recipient,
          token.address,
          token.decimals,
          token.isNative,
          token.tokenProgram,
          hasPositiveAmount ? amount.toString() : "native-fee-estimate",
        ] as const)
      : null;

  const { data, error, isLoading } = useSWR<SolanaTransferQuote, Error>(
    key,
    async () => {
      const { quoteSolanaTransfer } = await import("lib/solana/transfer");
      // A short SOL balance must not fail the quote: the form shows the fee and the rent from it and blocks Send.
      return quoteSolanaTransfer({
        owner: owner!,
        recipient,
        token: token!,
        amount: hasPositiveAmount ? amount : undefined,
      });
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
  // Errors carry the English key; getSolanaTransferErrorMessage translates them for the form.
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
        throw new Error("Connect a Solana wallet before sending");
      }
      if (inFlight.current) throw new Error("A transfer is already being sent");
      if (solanaTransferStore.getPending(owner)) {
        throw new Error("The previous transfer is not yet confirmed");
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
      let submittedRecord: SolanaTransferRecord | undefined;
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
            if (!mounted.current) throw new Error("The send form was closed before signing");
            if (solanaTransferStore.getPending(owner)) {
              throw new Error("The previous transfer is not yet confirmed");
            }
            if (!solanaActiveSession.getIsCurrent(session)) {
              throw new Error("Connected Solana wallet changed");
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
          isPending: () =>
            Boolean(
              submittedRecord?.signature &&
                solanaTransferStore.getBySignature(owner, submittedRecord.signature)?.status === "submitted"
            ),
          // Persisted once before broadcast: a late RPC response must never write over a newer transfer.
          onBeforeBroadcast: (signature) => {
            submittedRecord = toSubmittedRecord(signature, plan.lastValidBlockHeight);
            solanaTransferStore.submitted(owner, submittedRecord);
          },
        });

        const record = submittedRecord ?? toSubmittedRecord(signature, plan.lastValidBlockHeight);
        trackSolanaTransfer(record);
        return record;
      } catch (error) {
        const signature =
          error instanceof Error && "signature" in error ? (error.signature as string | undefined) : undefined;
        if (signature && lastValidBlockHeight !== undefined) {
          // A broadcast that failed after signing may still land; reuse the persisted record instead of writing again.
          const record = submittedRecord ?? toSubmittedRecord(signature, lastValidBlockHeight);
          trackSolanaTransfer(record);
        } else if (submittedRecord?.signature) {
          // Preflight rejection after onBeforeBroadcast: scope cleanup to this signature so a newer transfer stays intact.
          solanaTransferStore.resolveSubmitted(owner, submittedRecord.signature, { status: "failed" });
        } else {
          // Nothing was broadcast: clear the awaiting-signature state.
          solanaTransferStore.resolve(owner, { status: "failed" });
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
