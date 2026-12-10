import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY } from "config/localStorage";

import {
  classifyGmsolGtActionError,
  clearPendingGmsolBatchSubmissionsForTests,
  GmsolBatchInProgressError,
  GmsolBatchPendingError,
  runGmsolProgramBatchAction,
} from "../actions/sendGmsolProgramBatch";

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const POSITION_A = "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT";
const POSITION_B = "6dM9wd7J2W4w3YhB5E9R1k7n2vP8qT4xZ1mC3rF5sH7j";
const EARLIER_SIGNATURE = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const SESSION = { owner: OWNER };
const CLAIM_KEY = `${SOLANA_NETWORK_ID}:${OWNER}:claimGt`;

const mocks = vi.hoisted(() => ({
  signatureStatus: vi.fn(),
  isExpired: vi.fn(),
}));

vi.mock("config/ab", async (importOriginal) => ({
  ...(await importOriginal<typeof import("config/ab")>()),
  getIsSolanaNetworkEnabled: () => true,
}));

vi.mock("lib/solana/activeSession", () => ({
  solanaActiveSession: {
    getSession: () => SESSION,
    getIsCurrent: (session: unknown) => session === SESSION,
    getSigner: () => undefined,
  },
}));

vi.mock("lib/solana/rpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/solana/rpc")>()),
  getSolanaRpc: () => ({}),
}));

vi.mock("lib/solana/transactionExpiry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/solana/transactionExpiry")>()),
  fetchSolanaSignatureStatus: () => Promise.resolve({ value: [mocks.signatureStatus()] }),
  isSolanaTransactionExpired: () => Promise.resolve(mocks.isExpired()),
}));

function storePendingClaim(itemIds: string[]) {
  localStorage.setItem(
    GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY,
    JSON.stringify({
      [CLAIM_KEY]: { signature: EARLIER_SIGNATURE, lastValidBlockHeight: "1000", itemIds },
    })
  );
}

function readStored() {
  return JSON.parse(localStorage.getItem(GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY) ?? "{}");
}

describe("GT batch recovery after an uncertain submission", () => {
  beforeEach(() => {
    clearPendingGmsolBatchSubmissionsForTests();
    mocks.signatureStatus.mockReset();
    mocks.isExpired.mockReset();
  });
  afterEach(() => clearPendingGmsolBatchSubmissionsForTests());

  it("returns items of an earlier transaction that landed as confirmed and never rebuilds them", async () => {
    storePendingClaim([POSITION_A]);
    mocks.signatureStatus.mockReturnValue({ confirmationStatus: "confirmed", err: null, slot: 10n });
    const build = vi.fn().mockResolvedValue({ groups: [] });
    const onBatchConfirmed = vi.fn();

    const outcome = await runGmsolProgramBatchAction({
      actionKind: "claimGt",
      itemIds: [POSITION_A, POSITION_B],
      build,
      onBatchConfirmed,
    });

    expect(outcome.error).toBeUndefined();
    expect(outcome.results).toEqual([{ itemId: POSITION_A, status: "confirmed", signature: EARLIER_SIGNATURE }]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(build.mock.calls[0][0].itemIds).toEqual([POSITION_B]);
    expect(onBatchConfirmed).toHaveBeenCalledWith([POSITION_A], EARLIER_SIGNATURE);
    expect(readStored()[CLAIM_KEY]).toBeUndefined();
  });

  it("keeps a not-yet-expired submission pending, builds nothing and reports it as pending, not failed", async () => {
    storePendingClaim([POSITION_A]);
    mocks.signatureStatus.mockReturnValue(null);
    mocks.isExpired.mockReturnValue(false);
    const build = vi.fn();

    const error = await runGmsolProgramBatchAction({ actionKind: "claimGt", itemIds: [POSITION_A], build }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(GmsolBatchPendingError);
    expect(classifyGmsolGtActionError(error).kind).toBe("pending");
    expect(build).not.toHaveBeenCalled();
    expect(readStored()[CLAIM_KEY].signature).toBe(EARLIER_SIGNATURE);
  });

  it("rejects a second start of the same action while the first one is still running", async () => {
    let release: (value: { groups: [] }) => void = () => undefined;
    const build = vi.fn(() => new Promise<{ groups: [] }>((resolve) => (release = resolve)));

    const first = runGmsolProgramBatchAction({ actionKind: "unstakeLp", itemIds: [POSITION_A], build });
    await vi.waitFor(() => expect(build).toHaveBeenCalled());
    await expect(
      runGmsolProgramBatchAction({ actionKind: "unstakeLp", itemIds: [POSITION_A], build })
    ).rejects.toBeInstanceOf(GmsolBatchInProgressError);

    release({ groups: [] });
    await expect(first).resolves.toEqual({ results: [], confirmedSignatures: [], error: undefined });
    expect(build).toHaveBeenCalledTimes(1);
  });
});
