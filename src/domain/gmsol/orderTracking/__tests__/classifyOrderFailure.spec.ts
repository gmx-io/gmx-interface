import { describe, expect, it } from "vitest";

import {
  GmsolInsufficientSolError,
  GmsolPendingSubmissionError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
} from "domain/gmsol/transactions/errors";
import { SolanaWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

import { classifyOrderFailure } from "../classifyOrderFailure";

const placed = [{ signature: "orders", slot: 1n, owner: "owner", orderAddresses: ["order"] }];
type SendFields = Partial<Omit<ConstructorParameters<typeof GmsolTransactionError>[0], "parentError">>;
const sent = (parentError: Error, fields: SendFields = {}) =>
  new GmsolTransactionError({
    parentError,
    errorContext: "sending",
    submittedSignatures: [],
    pendingSignature: undefined,
    failedSignature: undefined,
    confirmedSignatures: [],
    trackingRequests: [],
    wrappedLamports: 0n,
    ...fields,
  });
const rejection = Object.assign(new Error("Signature declined"), { code: 4001 });
const expired = new GmsolSubmissionExpiredError("orders");
const timeout = new SolanaWalletPromptTimeoutError();
const chainFailure = new Error("Solana transaction failed: orders");
const setup = { submittedSignatures: ["setup"], confirmedSignatures: ["setup"] };

describe("Solana order failure classification", () => {
  it.each([
    ["a wallet rejection", sent(rejection), "failed", "rejected", []],
    ["a rejection after the setup confirmed", sent(rejection, setup), "failed", "prepared", ["setup"]],
    [
      "a rejection after an order transaction confirmed",
      sent(rejection, { submittedSignatures: ["orders"], confirmedSignatures: ["orders"], trackingRequests: placed }),
      "failed",
      "rejected",
      ["orders"],
    ],
    ["an expired order transaction", sent(expired, { errorContext: "pending" }), "failed", "expired", []],
    ["an expired earlier submission", expired, "failed", "expired", []],
    [
      "an expiry after the setup confirmed",
      sent(expired, { ...setup, errorContext: "pending" }),
      "failed",
      "prepared",
      ["setup"],
    ],
    [
      "an expiry with a pending signature",
      sent(expired, { errorContext: "pending", pendingSignature: "orders" }),
      "unknown",
      undefined,
      ["orders"],
    ],
    ["a wallet prompt timeout", sent(timeout), "failed", "walletTimeout", []],
    ["a wallet prompt timeout after the setup confirmed", sent(timeout, setup), "failed", "prepared", ["setup"]],
    [
      "insufficient SOL",
      sent(new GmsolInsufficientSolError(), { errorContext: "simulation" }),
      "failed",
      undefined,
      [],
      false,
      true,
    ],
    [
      "an on-chain failure",
      sent(chainFailure, { errorContext: "minting", submittedSignatures: ["orders"], failedSignature: "orders" }),
      "failed",
      undefined,
      ["orders"],
    ],
    [
      "an on-chain failure after the setup confirmed",
      sent(chainFailure, {
        ...setup,
        errorContext: "minting",
        submittedSignatures: ["setup", "orders"],
        failedSignature: "orders",
      }),
      "failed",
      "prepared",
      ["setup", "orders"],
    ],
    [
      "an ambiguous broadcast",
      sent(new Error("fetch failed"), { ...setup, pendingSignature: "orders" }),
      "unknown",
      undefined,
      ["setup", "orders"],
    ],
    [
      "a confirmation timeout",
      sent(new Error("Solana confirmation timed out"), {
        errorContext: "pending",
        submittedSignatures: ["orders"],
        pendingSignature: "orders",
      }),
      "unknown",
      undefined,
      ["orders"],
    ],
    [
      "a pending earlier submission",
      new GmsolPendingSubmissionError({ pendingSignature: "orders" }),
      "unknown",
      undefined,
      ["orders"],
    ],
    ["a plain error", new Error("The previous transaction failed. Review the order."), "failed", undefined, []],
    [
      "a setup that wrapped SOL once Pay is set to WSOL",
      sent(rejection, { ...setup, wrappedLamports: 3_000_000n }),
      "failed",
      "paySetToWsol",
      ["setup"],
      true,
    ],
    [
      "a setup that wrapped SOL while Pay stays",
      sent(rejection, { ...setup, wrappedLamports: 3_000_000n }),
      "failed",
      "prepared",
      ["setup"],
      false,
    ],
    [
      "SOL failure after setup",
      sent(new GmsolInsufficientSolError(), { ...setup, wrappedLamports: 3_000_000n }),
      "failed",
      "prepared",
      ["setup"],
      false,
      true,
    ],
    [
      "SOL failure after switching Pay",
      sent(new GmsolInsufficientSolError(), { ...setup, wrappedLamports: 3_000_000n }),
      "failed",
      "paySetToWsol",
      ["setup"],
      true,
      true,
    ],
    [
      "ambiguous SOL failure",
      sent(new GmsolInsufficientSolError(), { ...setup, pendingSignature: "orders" }),
      "unknown",
      undefined,
      ["setup", "orders"],
      false,
      false,
    ],
  ] as const)(
    "classifies %s",
    (_, error, submission, failure, signatures, isPaySetToWsol = false, insufficientSol = false) => {
      const state = classifyOrderFailure(error, isPaySetToWsol);
      expect([state.submission, state.failure, state.signatures, state.insufficientSol]).toEqual([
        submission,
        failure,
        signatures,
        insufficientSol,
      ]);
    }
  );
});
