import { createWalletClient, custom } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WALLET_BATCH_CONFIRMED_LATE_ERROR, WALLET_BATCH_PENDING_ERROR } from "lib/errors/customErrors";
import { TransactionCancelledError } from "lib/errors/transactionCancelledError";
import { getIsWalletBatchingDisabledForSession, getWalletBatchingSessionKey } from "lib/wallets/walletBatchingSession";
import { getViemChain } from "sdk/configs/chains";

import { getLatestTransactionId } from "../latestTransaction";
import { assertNoPendingWalletBatch, sendWalletCalls, type WalletCallsBatch } from "../sendWalletCalls";

const mocks = vi.hoisted(() => ({
  getConnectorClient: vi.fn(),
  sendCalls: vi.fn(),
  getCallsStatus: vi.fn(),
  pushEvent: vi.fn(),
  now: 0,
  connectorId: "io.metamask",
}));

vi.mock("@wagmi/core", () => ({
  getAccount: () => ({ connector: { uid: "connector", id: mocks.connectorId } }),
  getConnectorClient: mocks.getConnectorClient,
  getCallsStatus: mocks.getCallsStatus,
}));
vi.mock("viem/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("viem/actions")>()),
  sendCalls: mocks.sendCalls,
}));
// waiting for the status only moves a fake clock, so the timeout runs out instantly
vi.mock("lib/sleep", () => ({
  sleep: async (ms: number) => {
    mocks.now += ms;
  },
}));
vi.mock("lib/wallets/walletConfig", () => ({ getWagmiConfig: () => ({ chains: [] }) }));
vi.mock("lib/metrics", () => ({ metrics: { pushEvent: mocks.pushEvent } }));

const CHAIN_ID = 42161;
const TOKEN = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const ROUTER = "0x7452c558d45f8afC8c83dAe62C3f8A5BE19c71f6";
const APPROVE = { to: TOKEN, data: "0x095ea7b3" } as const;
const ACTION = { to: ROUTER, data: "0xac9650d8", value: 1n } as const;

let accountIndex = 0;

// the session store outlives a test, so every test gets its own account
function nextAccount() {
  accountIndex += 1;
  return `0x${accountIndex.toString(16).padStart(40, "0")}`;
}

function send(account: string, batch: Partial<WalletCallsBatch> = {}) {
  return sendWalletCalls({
    chainId: CHAIN_ID,
    account,
    calls: [APPROVE, ACTION],
    batch: { calls: [APPROVE], flow: "trade", atomicStatus: "ready", ...batch },
  });
}

function getOutcomes() {
  return mocks.pushEvent.mock.calls.map(([event]) => event.data.outcome);
}

function rpcError(code: number) {
  return Object.assign(new Error("wallet error"), { cause: { code } });
}

function getIsDisabled(account: string) {
  return getIsWalletBatchingDisabledForSession(
    getWalletBatchingSessionKey({ connectorUid: "connector", account, chainId: CHAIN_ID })
  );
}

describe("sendWalletCalls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.now = 0;
    mocks.connectorId = "io.metamask";
    vi.spyOn(Date, "now").mockImplementation(() => mocks.now);
    mocks.getConnectorClient.mockResolvedValue({ transport: { request: vi.fn() } });
    mocks.sendCalls.mockResolvedValue({ id: "bundle" });
    mocks.getCallsStatus.mockResolvedValue({
      status: "success",
      statusCode: 200,
      receipts: [{ transactionHash: "0xhash" }],
    });
  });

  it("sends the calls as one atomic batch and returns the hash of the mined transaction", async () => {
    const account = nextAccount();
    const onOutcome = vi.fn();

    await expect(send(account, { onOutcome })).resolves.toEqual({ transactionHash: "0xhash" });

    expect(mocks.getConnectorClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ account, assertChainId: false, chainId: CHAIN_ID })
    );
    expect(mocks.sendCalls).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        account,
        calls: [APPROVE, ACTION],
        chain: expect.objectContaining({ id: CHAIN_ID }),
        forceAtomic: true,
      })
    );
    expect(getOutcomes()).toEqual(["sent", "confirmed"]);
    expect(onOutcome.mock.calls.map(([outcome]) => outcome)).toEqual(["sent", "confirmed"]);
    expect(getIsDisabled(account)).toBe(false);
    expect(getLatestTransactionId()).toBe("bundle");
  });

  it("does not submit or disable batching if ownership changes while resolving the connector", async () => {
    const account = nextAccount();
    const client = Promise.withResolvers<object>();
    mocks.getConnectorClient.mockReturnValue(client.promise);
    let active = true;
    const pending = sendWalletCalls({
      chainId: CHAIN_ID,
      account,
      calls: [APPROVE, ACTION],
      batch: { calls: [APPROVE], flow: "trade", atomicStatus: "ready" },
      validateBeforeSend: () => {
        if (!active) throw new TransactionCancelledError();
      },
    });
    active = false;
    client.resolve({ chain: { id: CHAIN_ID }, transport: { request: vi.fn() } });
    await expect(pending).rejects.toThrow("Transaction cancelled");
    expect(mocks.sendCalls).not.toHaveBeenCalled();
    expect(getOutcomes()).toEqual([]);
    expect(getIsDisabled(account)).toBe(false);
  });

  it("reports a batch the wallet rejects with null as Unknown error, not as a crash TRD-33", async () => {
    const account = nextAccount();
    const { sendCalls } = await vi.importActual<typeof import("viem/actions")>("viem/actions");
    mocks.sendCalls.mockImplementation(sendCalls);
    mocks.getConnectorClient.mockResolvedValue(
      createWalletClient({
        account: account as `0x${string}`,
        chain: getViemChain(CHAIN_ID),
        transport: custom(
          {
            request: async () => {
              throw null;
            },
          },
          { retryCount: 0 }
        ),
      })
    );

    const error = await send(account).catch((e) => e);

    expect(error.message).toContain("Details: Unknown error");
    expect(getOutcomes()).toEqual(["failed"]);
  });

  it.each([
    { name: "the smart account upgrade is declined", code: 5750, outcome: "upgradeRejected" },
    { name: "the batch is rejected", code: 4001, outcome: "rejected" },
    { name: "the wallet has no wallet_sendCalls", code: -32601, outcome: "unsupported" },
    { name: "the wallet can't run it atomically", code: 5760, outcome: "unsupported" },
  ])("falls back to the step-by-step flow for the session when $name", async ({ code, outcome }) => {
    const account = nextAccount();
    mocks.sendCalls.mockRejectedValue(rpcError(code));

    await expect(send(account)).rejects.toThrow("wallet error");

    expect(getOutcomes()).toEqual([outcome]);
    expect(mocks.pushEvent.mock.calls[0][0].data).toMatchObject({
      errorCode: code,
      atomicStatus: "ready",
      callsCount: 2,
    });
    expect(getIsDisabled(account)).toBe(true);
  });

  it("fails without turning batching off when the mined batch reverts", async () => {
    const account = nextAccount();
    mocks.getCallsStatus.mockResolvedValue({ status: "failure", statusCode: 500, receipts: [] });

    await expect(send(account)).rejects.toThrow("Wallet call bundle failed");

    expect(getOutcomes()).toEqual(["sent", "failed"]);
    expect(getIsDisabled(account)).toBe(false);
  });

  it("waits past failed status requests until the wallet reports the result", async () => {
    mocks.getCallsStatus
      .mockRejectedValueOnce(new Error("status unavailable"))
      .mockResolvedValueOnce({ status: "pending", statusCode: 100 })
      .mockResolvedValueOnce({ status: "success", statusCode: 200, receipts: [{ transactionHash: "0xhash" }] });

    await expect(send(nextAccount())).resolves.toEqual({ transactionHash: "0xhash" });

    expect(mocks.getCallsStatus).toHaveBeenCalledTimes(3);
    expect(getOutcomes()).toEqual(["sent", "confirmed"]);
  });

  it("keeps a batch the wallet didn't report pending, and holds the next send of its flow until it lands", async () => {
    const account = nextAccount();
    const target = { chainId: CHAIN_ID, account, flow: "trade" };
    mocks.getCallsStatus.mockResolvedValue({ status: "pending", statusCode: 100 });

    await expect(send(account)).rejects.toThrow(WALLET_BATCH_PENDING_ERROR);
    expect(getOutcomes()).toEqual(["sent", "statusUnknown"]);

    // a retry would send the action a second time while the first batch can still land
    await expect(assertNoPendingWalletBatch(target)).rejects.toThrow(WALLET_BATCH_PENDING_ERROR);

    mocks.getCallsStatus.mockResolvedValue({
      status: "success",
      statusCode: 200,
      receipts: [{ transactionHash: "0xhash" }],
    });

    await expect(assertNoPendingWalletBatch(target)).rejects.toThrow(WALLET_BATCH_CONFIRMED_LATE_ERROR);
    await expect(assertNoPendingWalletBatch(target)).resolves.toBeUndefined();
    expect(getOutcomes()).toEqual(["sent", "statusUnknown", "confirmedLate"]);
  });

  it.each([
    { name: "a send of another flow", flow: "gmBuy", minutes: 4, status: "pending", expected: undefined },
    { name: "wallet still pending after 30 min", flow: "trade", minutes: 31, status: "pending", expected: "pending" },
    { name: "landed after 30 min", flow: "trade", minutes: 31, status: "success", expected: "late" },
    { name: "batch failed", flow: "trade", minutes: 4, status: "failure", expected: undefined },
    { name: "wallet doesn't know the batch", flow: "trade", minutes: 4, status: "unknown", expected: "pending" },
    { name: "no answer after 30 min", flow: "trade", minutes: 31, status: "unknown", expected: undefined },
    { name: "another wallet app", flow: "trade", minutes: 4, connectorId: "io.rabby", expected: "pending" },
  ])("pending batch: $name -> $expected", async ({ flow, minutes, status, connectorId, expected }) => {
    const account = nextAccount();
    mocks.getCallsStatus.mockResolvedValue({ status: "pending", statusCode: 100 });
    await expect(send(account)).rejects.toThrow(WALLET_BATCH_PENDING_ERROR);

    mocks.now = minutes * 60 * 1000;
    mocks.connectorId = connectorId ?? mocks.connectorId;
    mocks.getCallsStatus.mockReset();
    if (status === "unknown") {
      mocks.getCallsStatus.mockRejectedValue(rpcError(5730));
    } else {
      mocks.getCallsStatus.mockResolvedValue({ status, receipts: [] });
    }

    const guard = assertNoPendingWalletBatch({ chainId: CHAIN_ID, account, flow });
    const expectedError = { pending: WALLET_BATCH_PENDING_ERROR, late: WALLET_BATCH_CONFIRMED_LATE_ERROR }[
      expected ?? ""
    ];

    await (expectedError ? expect(guard).rejects.toThrow(expectedError) : expect(guard).resolves.toBeUndefined());
  });

  it("removes only its own batch when another tab's batch is still pending", async () => {
    const account = nextAccount();
    mocks.sendCalls.mockResolvedValueOnce({ id: "first" });
    mocks.getCallsStatus.mockResolvedValue({ status: "pending", statusCode: 100 });
    await expect(send(account)).rejects.toThrow(WALLET_BATCH_PENDING_ERROR);

    mocks.sendCalls.mockResolvedValueOnce({ id: "second" });
    mocks.getCallsStatus.mockResolvedValue({ status: "success", receipts: [{ transactionHash: "0xhash" }] });
    await expect(send(account)).resolves.toEqual({ transactionHash: "0xhash" });

    mocks.getCallsStatus.mockImplementation(async (_config, { id }) => ({
      status: id === "first" ? "pending" : "success",
    }));
    await expect(assertNoPendingWalletBatch({ chainId: CHAIN_ID, account, flow: "trade" })).rejects.toThrow(
      WALLET_BATCH_PENDING_ERROR
    );
  });
});
