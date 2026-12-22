import { describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import type { WalletSigner } from "lib/wallets";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { getRawRelayerParams } from "sdk/utils/express";
import { OrderType } from "sdk/utils/orders/types";
import { type BatchOrderTxnParams, getBatchExternalCalls } from "sdk/utils/orderTransactions";

import { buildAndSignExpressBatchOrderTxn, getExpressBatchSubaccount } from "../expressOrderUtils";

const signed = vi.hoisted(() => ({ verifyingContract: undefined as string | undefined }));

vi.mock("lib/wallets/signing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/wallets/signing")>()),
  signTypedData: async ({ domain }: { domain: { verifyingContract: string } }) => {
    signed.verifyingContract = domain.verifyingContract;
    throw new Error("signed");
  },
}));

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const WETH = getWrappedToken(ARBITRUM);
const delayedCancel: BatchOrderTxnParams = {
  createOrderParams: [],
  updateOrderParams: [],
  cancelOrderParams: [{ orderKey: `0x${"ab".repeat(32)}`, orderType: OrderType.LimitDecrease }],
  isDelayedOrderChange: true,
};

describe("delayed order changes over the relay TRD-362", () => {
  it.each([
    { isGmxAccount: false, isSubaccount: false, router: "GelatoRelayOrderChangeRouter" },
    { isGmxAccount: false, isSubaccount: true, router: "SubaccountGelatoRelayOrderChangeRouter" },
    { isGmxAccount: true, isSubaccount: false, router: "MultichainOrderChangeRouter" },
    { isGmxAccount: true, isSubaccount: true, router: "MultichainSubaccountOrderChangeRouter" },
  ] as const)("signs for $router", async ({ isGmxAccount, isSubaccount, router }) => {
    signed.verifyingContract = undefined;
    const txn = buildAndSignExpressBatchOrderTxn({
      chainId: ARBITRUM,
      batchParams: delayedCancel,
      spikeBufferGasPrice: undefined,
      relayParamsPayload: getRawRelayerParams({
        chainId: ARBITRUM,
        gasPaymentTokenAddress: USDC.address,
        relayerFeeTokenAddress: WETH.address,
        feeParams: { feeToken: USDC.address, feeAmount: 1n, feeSwapPath: [] },
        externalCalls: getBatchExternalCalls(delayedCancel),
        tokenPermits: [],
      }),
      relayerFeeTokenAddress: WETH.address,
      relayerFeeAmount: 1n,
      subaccount: isSubaccount ? createMockSubaccount() : undefined,
      signer: {
        address: ACCOUNT,
        provider: { getNetwork: async () => ({ chainId: BigInt(ARBITRUM) }) },
      } as unknown as WalletSigner,
      isGmxAccount,
    });

    await expect(txn).rejects.toThrow("signed");
    expect(signed.verifyingContract).toBe(getContract(ARBITRUM, router));
  });

  it("signs a delayed batch with the main wallet while the 1CT approval isn't applied on chain", () => {
    const applied = createMockSubaccount();
    const unapplied = { ...applied, signedApproval: { ...applied.signedApproval, shouldAdd: true } };

    expect(getExpressBatchSubaccount(delayedCancel, applied)).toBe(applied);
    expect(getExpressBatchSubaccount(delayedCancel, unapplied)).toBeUndefined();
    expect(getExpressBatchSubaccount({ ...delayedCancel, isDelayedOrderChange: false }, unapplied)).toBe(unapplied);
  });
});
