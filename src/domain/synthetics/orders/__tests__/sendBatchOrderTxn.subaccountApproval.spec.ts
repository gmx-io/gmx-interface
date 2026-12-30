import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { TxnEventName } from "lib/transactions";
import type { WalletSigner } from "lib/wallets";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { getRawRelayerParams, GmxRelayError } from "sdk/utils/express";
import { OrderType } from "sdk/utils/orders/types";
import { getEmptyExternalCallsPayload } from "sdk/utils/orderTransactions";
import type { SignedSubaccountApproval, SubaccountOnchainData } from "sdk/utils/subaccount";

import { type BatchOrderTxnCtx, sendBatchOrderTxn } from "../sendBatchOrderTxn";

const mocks = vi.hoisted(() => ({
  buildAndSign: vi.fn(),
  getSubaccountOnchainData: vi.fn(),
  sendExpressTransaction: vi.fn(),
}));

vi.mock("lib/wallets/walletConfig", () => ({ getPublicClientWithRpc: () => ({}) }));
vi.mock("domain/synthetics/express/expressOrderUtils", () => ({
  buildAndSignExpressBatchOrderTxn: mocks.buildAndSign,
  GAS_SIMULATION_TIMEOUT_MS: 3_000,
}));
vi.mock("domain/synthetics/subaccount/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSubaccountOnchainData: mocks.getSubaccountOnchainData,
}));
vi.mock("lib/transactions/sendExpressTransaction", () => ({ sendExpressTransaction: mocks.sendExpressTransaction }));

const OWNER = "0x0000000000000000000000000000000000000001";
const OTHER_SUBACCOUNT = "0x0000000000000000000000000000000000000002";
const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const WETH = getWrappedToken(ARBITRUM);
const NEW_APPROVAL = "0x1111";
const EMPTY_APPROVAL = "0x";

const SUBACCOUNT = createMockSubaccount();
const NOT_LANDED: SubaccountOnchainData = {
  ...SUBACCOUNT.onchainData,
  active: false,
  maxAllowedCount: 0n,
  expiresAt: 0n,
  approvalNonce: 5n,
  multichainApprovalNonce: 5n,
};
const LANDED: SubaccountOnchainData = {
  ...SUBACCOUNT.onchainData,
  maxAllowedCount: 90n,
  approvalNonce: 6n,
  multichainApprovalNonce: 5n,
};
const OLD_LIMITS: SubaccountOnchainData = { ...LANDED, maxAllowedCount: 10n, approvalNonce: 5n };
const LANDED_GMX_ACCOUNT: SubaccountOnchainData = { ...LANDED, approvalNonce: 5n, multichainApprovalNonce: 6n };

function makeApproval(isGmxAccount: boolean): SignedSubaccountApproval {
  return {
    ...SUBACCOUNT.signedApproval,
    shouldAdd: true,
    expiresAt: LANDED.expiresAt,
    maxAllowedCount: LANDED.maxAllowedCount,
    nonce: 5n,
    signature: NEW_APPROVAL,
    subaccountRouterAddress: getContract(
      ARBITRUM,
      isGmxAccount ? "MultichainSubaccountRouter" : "SubaccountGelatoRelayRouter"
    ),
  };
}

let events: { name: TxnEventName; at: number; ctx: BatchOrderTxnCtx }[] = [];

function startOrder({
  isGmxAccount = false,
  signature = NEW_APPROVAL,
  subaccount = SUBACCOUNT.address as string,
} = {}) {
  const order = sendBatchOrderTxn({
    chainId: ARBITRUM,
    signer: { address: OWNER } as WalletSigner,
    isGmxAccount,
    provider: {} as any,
    batchParams: {
      createOrderParams: [],
      updateOrderParams: [],
      cancelOrderParams: ["1", "2", "3"].map((key) => ({
        orderKey: `0x${key.repeat(64)}`,
        orderType: OrderType.LimitDecrease,
      })),
    },
    expressParams: {
      isGmxAccount,
      subaccount: {
        ...SUBACCOUNT,
        onchainData: NOT_LANDED,
        signedApproval: { ...makeApproval(isGmxAccount), signature, subaccount },
      },
      relayParamsPayload: getRawRelayerParams({
        chainId: ARBITRUM,
        gasPaymentTokenAddress: USDC.address,
        relayerFeeTokenAddress: WETH.address,
        feeParams: { feeToken: USDC.address, feeAmount: 1n, feeSwapPath: [] },
        externalCalls: getEmptyExternalCallsPayload(),
        tokenPermits: [],
      }),
      gasPaymentParams: {},
      gasPaymentValidations: {},
    } as unknown as ExpressTxnParams,
    simulationParams: undefined,
    callback: (event) => events.push({ name: event.event, at: Date.now(), ctx: event.data }),
  });
  order.catch(() => undefined);

  return order;
}

async function sendOrder(params?: Parameters<typeof startOrder>[0]) {
  const startedAt = Date.now();
  let settledAt = startedAt;
  const order = startOrder(params).finally(() => {
    settledAt = Date.now();
  });
  order.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(4_000);
  await order;

  return { waitedMs: settledAt - startedAt };
}

const getSignedApprovals = () => mocks.buildAndSign.mock.calls.map(([p]) => p.subaccount.signedApproval.signature);

describe("sendBatchOrderTxn with a One-Click approval another order has just sent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    events = [];
    localStorage.clear();
    vi.useFakeTimers();
    mocks.buildAndSign.mockResolvedValue({ callData: "0x", to: "0x", feeToken: "0x", feeAmount: 1n });
    mocks.sendExpressTransaction.mockResolvedValue({ taskId: "task" });
    mocks.getSubaccountOnchainData.mockResolvedValue(NOT_LANDED);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { name: "wallet", before: NOT_LANDED, landed: LANDED },
    { name: "GMX Account", isGmxAccount: true, before: NOT_LANDED, landed: LANDED_GMX_ACCOUNT },
    { name: "wallet, changed limits", before: OLD_LIMITS, landed: LANDED },
    { name: "wallet, slow RPC", readMs: 1_600, before: NOT_LANDED, landed: LANDED },
    { name: "wallet, from a tab hidden for a minute", pauseMs: 60_000, before: LANDED, landed: LANDED },
  ])("sends the next orders without the approval once it is on chain: $name TRD-354", async (testCase) => {
    const { isGmxAccount = false, pauseMs = 0, readMs = 0, before, landed } = testCase;
    await sendOrder({ isGmxAccount });
    await sendOrder({ isGmxAccount: !isGmxAccount, signature: "0x2222" });
    await sendOrder({ isGmxAccount, signature: "0x3333", subaccount: OTHER_SUBACCOUNT });
    expect(mocks.getSubaccountOnchainData).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(pauseMs);

    const landsAt = Date.now() + (pauseMs || readMs ? 0 : 2_000);
    mocks.getSubaccountOnchainData.mockImplementation(async () => {
      const onchainData = Date.now() < landsAt ? before : landed;
      await new Promise((resolve) => setTimeout(resolve, readMs));
      return onchainData;
    });
    if (!readMs) {
      mocks.getSubaccountOnchainData.mockReturnValueOnce(
        pauseMs ? Promise.reject(new Error("rpc down")) : new Promise(() => undefined)
      );
    }
    events = [];
    const clickedAt = Date.now();
    const orders = [startOrder({ isGmxAccount })];
    await vi.advanceTimersByTimeAsync(1_100);
    orders.push(startOrder({ isGmxAccount }));
    await vi.advanceTimersByTimeAsync(4_000);
    await Promise.all(orders);

    expect(mocks.getSubaccountOnchainData).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: ARBITRUM, subaccountAddress: SUBACCOUNT.address })
    );
    const sent = mocks.buildAndSign.mock.calls.map(([params]) => params);
    expect(getSignedApprovals()).toEqual([NEW_APPROVAL, "0x2222", "0x3333", EMPTY_APPROVAL, EMPTY_APPROVAL]);
    expect(sent[3].subaccount.onchainData).toEqual(landed);
    expect(events[0]).toMatchObject({ name: TxnEventName.Submitted, at: clickedAt });
    expect(events.at(-1)?.ctx.expressParams?.subaccount?.signedApproval.signature).toBe(EMPTY_APPROVAL);
  });

  it("keeps identical orders that waited together different for the relay", async () => {
    const { buildAndSignExpressBatchOrderTxn } = await vi.importActual<
      typeof import("domain/synthetics/express/expressOrderUtils")
    >("domain/synthetics/express/expressOrderUtils");
    mocks.buildAndSign.mockImplementation((params) =>
      buildAndSignExpressBatchOrderTxn({ ...params, emptySignature: true })
    );
    vi.setSystemTime(1_800_000_000_000);
    await sendOrder();
    setTimeout(() => mocks.getSubaccountOnchainData.mockResolvedValue(LANDED), 1_950);
    const orders = [startOrder()];
    await vi.advanceTimersByTimeAsync(1_100);
    orders.push(startOrder());
    await vi.advanceTimersByTimeAsync(4_000);
    await Promise.all(orders);

    // the relay treats a repeated payload as a duplicate and does not send it
    const [, second, third] = mocks.sendExpressTransaction.mock.calls.map(([{ txnData }]) => txnData.callData);
    expect(getSignedApprovals()).toEqual([NEW_APPROVAL, EMPTY_APPROVAL, EMPTY_APPROVAL]);
    expect(second).not.toBe(third);
  });

  it.each([
    { name: "never lands", readOnchainData: () => Promise.resolve(NOT_LANDED), waitMs: 3_000 },
    { name: "cannot be read", readOnchainData: () => new Promise(() => undefined), waitMs: 3_000 },
    {
      name: "belongs to a session that is off",
      readOnchainData: () => Promise.resolve({ ...LANDED, active: false }),
      waitMs: 3_000,
    },
    // both keep the approval, so the relay refuses it and the app shows how to refresh the session
    {
      name: "belongs to a session without enough actions left",
      readOnchainData: () => Promise.resolve({ ...LANDED, currentActionsCount: 88n }),
      waitMs: 0,
    },
    {
      name: "belongs to an expired session",
      readOnchainData: () => Promise.resolve({ ...LANDED, expiresAt: 1n }),
      waitMs: 0,
    },
    {
      name: "was sent a minute ago and never landed",
      pauseMs: 60_000,
      readOnchainData: () => Promise.resolve(NOT_LANDED),
      waitMs: 0,
    },
  ])("keeps the approval when it $name", async ({ readOnchainData, waitMs, pauseMs = 0 }) => {
    await sendOrder();
    await vi.advanceTimersByTimeAsync(pauseMs);
    mocks.getSubaccountOnchainData.mockImplementation(readOnchainData);

    const { waitedMs } = await sendOrder();

    expect(waitedMs).toBeGreaterThanOrEqual(waitMs);
    expect(waitedMs).toBeLessThan(waitMs + 10);
    expect(getSignedApprovals()).toEqual([NEW_APPROVAL, NEW_APPROVAL]);
  });

  it.each([
    { name: "failed before the relay", mock: mocks.buildAndSign, error: new Error("no signature"), waits: false },
    {
      name: "failed while another one was in flight",
      isApprovalInFlight: true,
      mock: mocks.buildAndSign,
      error: new Error("no signature"),
      waits: true,
    },
    {
      name: "had an older approval",
      signature: "0x2222",
      mock: mocks.sendExpressTransaction,
      error: new GmxRelayError("timeout"),
      waits: false,
    },
    {
      name: "was refused by the relay",
      mock: mocks.sendExpressTransaction,
      error: new GmxRelayError("bad request", 400),
      waits: false,
    },
    {
      name: "was refused after another one had taken its approval",
      isRefusedLate: true,
      mock: mocks.sendExpressTransaction,
      error: new GmxRelayError("bad request", 400),
      waits: true,
    },
    {
      name: "got no answer and then a refusal from the relay",
      mock: mocks.sendExpressTransaction,
      firstError: new GmxRelayError("timeout"),
      error: new GmxRelayError("bad request", 400),
      waits: true,
    },
    {
      name: "got no answer from the relay",
      mock: mocks.sendExpressTransaction,
      error: new GmxRelayError("timeout"),
      waits: true,
    },
  ])("after an order that $name, the next one waits: $waits", async (testCase) => {
    const { isApprovalInFlight, isRefusedLate, signature, mock, firstError, error, waits } = testCase;
    if (isApprovalInFlight) {
      await sendOrder();
    }
    if (isRefusedLate) {
      mock.mockReturnValueOnce(new Promise((_, reject) => setTimeout(() => reject(error), 5_000)));
      const order = startOrder();
      await vi.advanceTimersByTimeAsync(1_100);
      await sendOrder();
      await expect(order).rejects.toThrow();
    } else {
      mock.mockRejectedValue(error);
      if (firstError) {
        mock.mockRejectedValueOnce(firstError);
      }
      await expect(sendOrder({ signature })).rejects.toThrow();
    }
    mocks.getSubaccountOnchainData.mockClear();
    mocks.buildAndSign.mockResolvedValue({ callData: "0x", to: "0x", feeToken: "0x", feeAmount: 1n });
    mocks.sendExpressTransaction.mockResolvedValue({ taskId: "task" });

    await sendOrder();

    expect(mocks.getSubaccountOnchainData.mock.calls.length > 0).toBe(waits);
  });
});
