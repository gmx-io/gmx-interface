import { zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

import type { TokensData } from "domain/tokens";
import { ARBITRUM, MEGAETH, SOURCE_BASE_MAINNET } from "sdk/configs/chainIds";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import {
  estimateWithOtherFeeBalanceFallback,
  getCanWalletPayClassic,
  getFeeBalanceDecision,
  getIsPositionActionGmxAccount,
  getOrdersActionFeeBalance,
} from "../feeBalance";
import type { ExpressTxnParams } from "../types";
import { withWalletOrdersActionClassicTxnCost } from "../useOrdersActionExpressParams";
import {
  getIsWalletClassicTxnCostNeeded,
  getNextWalletClassicTxnCost,
  getWalletClassicTxnApproval,
  getWithWalletClassicTxnCost,
  type WalletClassicTxnApproval,
  type WalletClassicTxnCost,
} from "../useRelayerFeeHandler";

type Balance = "gmxAccount" | "wallet";

const ONE_ETH = 10n ** 18n;
const RELAYER_FEE = ONE_ETH / 10_000n;
// on Arbitrum a Classic execution fee also pays the priority allowance that Express leaves out
const CLASSIC_EXECUTION_FEE = 2n * RELAYER_FEE;

function makeExpressParams({
  isGmxAccount,
  canPay,
  isBalanceLoaded = true,
}: {
  isGmxAccount: boolean;
  canPay: boolean;
  isBalanceLoaded?: boolean;
}) {
  return {
    isGmxAccount,
    gasPaymentParams: { totalRelayerFeeTokenAmount: RELAYER_FEE },
    classicExecutionFeeAmount: CLASSIC_EXECUTION_FEE,
    gasPaymentValidations: {
      isValid: canPay,
      isOutGasTokenBalance: !canPay,
      needGasPaymentTokenApproval: false,
      isGasPaymentTokenBalanceLoaded: isBalanceLoaded,
    },
  } as unknown as ExpressTxnParams;
}

function makeTokensData(walletEth: bigint | undefined): TokensData {
  return (walletEth === undefined ? {} : { [zeroAddress]: { walletBalance: walletEth } }) as unknown as TokensData;
}

describe("fee balance of position and order actions TRD-44", () => {
  it.each([
    { srcChainId: undefined, isExpressEnabled: true, positionLastSrcChainId: BigInt(ARBITRUM), expected: true },
    {
      srcChainId: undefined,
      isExpressEnabled: true,
      positionLastSrcChainId: BigInt(SOURCE_BASE_MAINNET),
      expected: true,
    },
    { srcChainId: undefined, isExpressEnabled: true, positionLastSrcChainId: 0n, expected: false },
    { srcChainId: undefined, isExpressEnabled: true, positionLastSrcChainId: undefined, expected: false },
    { srcChainId: undefined, isExpressEnabled: false, positionLastSrcChainId: BigInt(ARBITRUM), expected: false },
    { srcChainId: SOURCE_BASE_MAINNET, isExpressEnabled: true, positionLastSrcChainId: 0n, expected: true },
  ])(
    "a TP/SL for a position last sent from $positionLastSrcChainId pays from the GMX Account: $expected (wallet chain $srcChainId, Express $isExpressEnabled)",
    ({ srcChainId, isExpressEnabled, positionLastSrcChainId, expected }) => {
      expect(getIsPositionActionGmxAccount({ srcChainId, isExpressEnabled, positionLastSrcChainId })).toBe(expected);
    }
  );

  it.each([
    {
      srcChainId: undefined,
      isExpressEnabled: true,
      orderSrcChainIds: [BigInt(ARBITRUM)],
      isGmxAccount: true,
      canUseOtherBalance: true,
    },
    {
      srcChainId: undefined,
      isExpressEnabled: true,
      orderSrcChainIds: [0n],
      isGmxAccount: false,
      canUseOtherBalance: true,
    },
    {
      srcChainId: undefined,
      isExpressEnabled: true,
      orderSrcChainIds: [0n, BigInt(ARBITRUM)],
      isGmxAccount: true,
      canUseOtherBalance: true,
    },
    {
      srcChainId: undefined,
      isExpressEnabled: false,
      orderSrcChainIds: [BigInt(ARBITRUM)],
      isGmxAccount: false,
      canUseOtherBalance: false,
    },
    {
      srcChainId: SOURCE_BASE_MAINNET,
      isExpressEnabled: true,
      orderSrcChainIds: [0n],
      isGmxAccount: true,
      canUseOtherBalance: false,
    },
    {
      chainId: MEGAETH,
      srcChainId: undefined,
      isExpressEnabled: true,
      orderSrcChainIds: [0n],
      isGmxAccount: false,
      canUseOtherBalance: false,
    },
  ])(
    "an edit or a cancel of orders from $orderSrcChainIds tries the GMX Account first: $isGmxAccount, may use the other balance: $canUseOtherBalance (chain $chainId, wallet chain $srcChainId, Express $isExpressEnabled)",
    ({ chainId = ARBITRUM, srcChainId, isExpressEnabled, orderSrcChainIds, isGmxAccount, canUseOtherBalance }) => {
      const orders = orderSrcChainIds.map((orderSrcChainId) => ({ srcChainId: orderSrcChainId }));

      expect(getOrdersActionFeeBalance({ chainId, srcChainId, isExpressEnabled, orders })).toEqual({
        isGmxAccount,
        canUseOtherBalance,
      });
    }
  );

  const SETTLED_CAN = { canPay: true, isSettled: true };
  const SETTLED_CANNOT = { canPay: false, isSettled: true };
  const PENDING = { canPay: false, isSettled: false };
  const MISSING = { canPay: undefined, isSettled: true };
  const NOT_LOADED = { canPay: false, isSettled: true, isBalanceLoaded: false };

  it.each([
    { own: "gmxAccount", gmx: SETTLED_CAN, wallet: SETTLED_CAN, walletEth: 0n, canUseOther: true, payer: "own" },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: SETTLED_CAN, walletEth: 0n, canUseOther: true, payer: "other" },
    {
      own: "gmxAccount",
      gmx: SETTLED_CANNOT,
      wallet: SETTLED_CANNOT,
      walletEth: ONE_ETH,
      canUseOther: true,
      payer: "other",
    },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: SETTLED_CANNOT, walletEth: 0n, canUseOther: true, payer: "own" },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: MISSING, walletEth: 0n, canUseOther: true, payer: "own" },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: MISSING, walletEth: ONE_ETH, canUseOther: true, payer: "other" },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: SETTLED_CAN, walletEth: 0n, canUseOther: false, payer: "own" },
    { own: "gmxAccount", gmx: SETTLED_CANNOT, wallet: PENDING, walletEth: 0n, canUseOther: true, payer: undefined },
    { own: "gmxAccount", gmx: PENDING, wallet: SETTLED_CAN, walletEth: 0n, canUseOther: true, payer: undefined },
    {
      own: "gmxAccount",
      gmx: NOT_LOADED,
      wallet: SETTLED_CAN,
      walletEth: ONE_ETH,
      canUseOther: true,
      payer: undefined,
    },
    {
      own: "gmxAccount",
      gmx: SETTLED_CANNOT,
      wallet: NOT_LOADED,
      walletEth: ONE_ETH,
      canUseOther: true,
      payer: undefined,
    },
    { own: "wallet", gmx: SETTLED_CAN, wallet: SETTLED_CANNOT, walletEth: ONE_ETH, canUseOther: true, payer: "own" },
    {
      own: "wallet",
      gmx: SETTLED_CAN,
      wallet: SETTLED_CANNOT,
      walletEth: CLASSIC_EXECUTION_FEE,
      canUseOther: true,
      payer: "own",
    },
    // TRD-323: the ETH covers the Express fee, but the order would go as Classic
    {
      own: "wallet",
      gmx: SETTLED_CAN,
      wallet: SETTLED_CANNOT,
      walletEth: RELAYER_FEE,
      canUseOther: true,
      payer: "other",
    },
    { own: "wallet", gmx: SETTLED_CAN, wallet: SETTLED_CANNOT, walletEth: 1n, canUseOther: true, payer: "other" },
    {
      own: "wallet",
      gmx: SETTLED_CAN,
      wallet: SETTLED_CANNOT,
      walletEth: undefined,
      canUseOther: true,
      payer: undefined,
    },
    { own: "wallet", gmx: SETTLED_CAN, wallet: SETTLED_CANNOT, walletEth: 0n, canUseOther: true, payer: "other" },
    { own: "wallet", gmx: SETTLED_CAN, wallet: MISSING, walletEth: 0n, canUseOther: true, payer: "other" },
    { own: "wallet", gmx: SETTLED_CANNOT, wallet: SETTLED_CANNOT, walletEth: 0n, canUseOther: true, payer: "own" },
  ])(
    "the $own balance pays its own action and the other balance only when it cannot: payer $payer (GMX Account $gmx.canPay, wallet Express $wallet.canPay, wallet ETH $walletEth)",
    ({ own, gmx, wallet, walletEth, canUseOther, payer }) => {
      const isGmxAccount = own === "gmxAccount";
      const toEstimate = (
        estimate: { canPay: boolean | undefined; isSettled: boolean; isBalanceLoaded?: boolean },
        isGmxAccountEstimate: boolean
      ) => ({
        isSettled: estimate.isSettled,
        expressParams:
          estimate.canPay === undefined
            ? undefined
            : makeExpressParams({
                isGmxAccount: isGmxAccountEstimate,
                canPay: estimate.canPay,
                isBalanceLoaded: estimate.isBalanceLoaded,
              }),
      });

      const decision = getFeeBalanceDecision({
        isGmxAccount,
        canUseOtherBalance: canUseOther,
        own: toEstimate(isGmxAccount ? gmx : wallet, isGmxAccount),
        other: toEstimate(isGmxAccount ? wallet : gmx, !isGmxAccount),
        tokensData: makeTokensData(walletEth),
      });

      expect(decision.payer).toBe(payer);
    }
  );

  it.each<{
    own: Balance;
    gmxCanPay: boolean;
    gmxBalanceLoaded?: boolean;
    walletCanPay: boolean;
    canUseOther: boolean;
    payer: Balance;
    estimated: Balance[];
  }>([
    {
      own: "gmxAccount",
      gmxCanPay: true,
      walletCanPay: true,
      canUseOther: true,
      payer: "gmxAccount",
      estimated: ["gmxAccount"],
    },
    {
      own: "gmxAccount",
      gmxCanPay: false,
      walletCanPay: true,
      canUseOther: true,
      payer: "wallet",
      estimated: ["gmxAccount", "wallet"],
    },
    {
      own: "gmxAccount",
      gmxCanPay: false,
      walletCanPay: false,
      canUseOther: true,
      payer: "gmxAccount",
      estimated: ["gmxAccount", "wallet"],
    },
    {
      own: "gmxAccount",
      gmxCanPay: false,
      walletCanPay: true,
      canUseOther: false,
      payer: "gmxAccount",
      estimated: ["gmxAccount"],
    },
    {
      own: "wallet",
      gmxCanPay: true,
      walletCanPay: false,
      canUseOther: true,
      payer: "gmxAccount",
      estimated: ["wallet", "gmxAccount"],
    },
    {
      own: "gmxAccount",
      gmxCanPay: false,
      gmxBalanceLoaded: false,
      walletCanPay: true,
      canUseOther: true,
      payer: "gmxAccount",
      estimated: ["gmxAccount"],
    },
  ])(
    "a cancel of $own orders is paid by $payer (GMX Account can pay $gmxCanPay, wallet can pay $walletCanPay, other balance allowed $canUseOther)",
    async ({ own, gmxCanPay, gmxBalanceLoaded, walletCanPay, canUseOther, payer, estimated }) => {
      const paramsByBalance: Record<Balance, ExpressTxnParams> = {
        gmxAccount: makeExpressParams({ isGmxAccount: true, canPay: gmxCanPay, isBalanceLoaded: gmxBalanceLoaded }),
        wallet: makeExpressParams({ isGmxAccount: false, canPay: walletCanPay }),
      };
      const estimatedBalances: Balance[] = [];

      const result = await estimateWithOtherFeeBalanceFallback({
        isGmxAccount: own === "gmxAccount",
        canUseOtherBalance: canUseOther,
        tokensData: makeTokensData(0n),
        estimate: async (isGmxAccount) => {
          const balance = isGmxAccount ? "gmxAccount" : "wallet";
          estimatedBalances.push(balance);
          return paramsByBalance[balance];
        },
      });

      expect(result.isGmxAccount).toBe(payer === "gmxAccount");
      expect(result.expressParams).toBe(paramsByBalance[payer]);
      expect(estimatedBalances).toEqual(estimated);
    }
  );
});

describe("wallet Classic cost of the order forms TRD-323", () => {
  const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const OTHER_ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const GAS_COST = RELAYER_FEE / 10n;
  // order count of the batch and whether it runs an external swap
  const BATCH = "1:false";
  const BATCH_WITH_TP = "2:false";
  type Batch = { chainId: number; account: string; batchKey: string };
  // `formBatch`: the batch the form shows when the estimate answers, the row's batch by default
  type Estimate = WalletClassicTxnCost & { formBatch?: Partial<Batch> };
  const estimate = (
    cost: WalletClassicTxnCost["cost"],
    {
      approval = "allowance",
      isTokenPermitRejected = false,
      ...batch
    }: Partial<Batch> & { approval?: WalletClassicTxnApproval; isTokenPermitRejected?: boolean } = {}
  ): Estimate => ({
    chainId: ARBITRUM,
    account: ACCOUNT,
    batchKey: BATCH,
    ...batch,
    approval,
    cost,
    isTokenPermitRejected,
    tokenPermitsKey: "",
  });

  it.each<{
    case: string;
    walletEth: bigint;
    estimates: Estimate[];
    expected: "pending" | "can" | "cannot";
    batchKey?: string;
    approval?: WalletClassicTxnApproval;
    isAllowanceLoading?: boolean;
    canPayFee?: boolean;
    isGasPaymentTokenSpentFirst?: boolean;
    canFallBackToClassic?: boolean;
  }>([
    { case: "waits for the first estimate", walletEth: CLASSIC_EXECUTION_FEE, estimates: [], expected: "pending" },
    {
      case: "waits for an estimate of the current account",
      walletEth: ONE_ETH,
      estimates: [estimate({ gasCost: GAS_COST }, { account: OTHER_ACCOUNT })],
      expected: "pending",
    },
    {
      case: "waits for an estimate of the current network",
      walletEth: ONE_ETH,
      estimates: [estimate({ gasCost: GAS_COST }, { chainId: MEGAETH })],
      expected: "pending",
    },
    {
      case: "blocks 1 wei short of the Classic fee and gas",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST })],
      expected: "cannot",
    },
    {
      case: "allows the Classic fee and gas",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST,
      estimates: [estimate({ gasCost: GAS_COST })],
      expected: "can",
    },
    {
      case: "blocks when the node refuses the estimate for funds",
      walletEth: ONE_ETH,
      estimates: [estimate({ isInsufficientFunds: true })],
      expected: "cannot",
    },
    {
      case: "takes the newest estimate",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST,
      estimates: [estimate({ gasCost: GAS_COST + 1n }), estimate({ gasCost: GAS_COST })],
      expected: "can",
    },
    {
      case: "keeps the last estimate when the next one fails",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST }), estimate(undefined)],
      expected: "cannot",
    },
    {
      case: "keeps the last estimate over the approximate cost of a failed one",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST }), estimate({ gasCost: GAS_COST / 2n, isApproximate: true })],
      expected: "cannot",
    },
    {
      case: "drops an old refusal for funds when the next estimate fails",
      walletEth: ONE_ETH,
      estimates: [estimate({ isInsufficientFunds: true }), estimate({ gasCost: GAS_COST, isApproximate: true })],
      expected: "can",
    },
    {
      case: "waits for an estimate of the batch once it gains an order",
      walletEth: ONE_ETH,
      batchKey: BATCH_WITH_TP,
      estimates: [{ ...estimate({ gasCost: GAS_COST }), formBatch: { batchKey: BATCH } }],
      expected: "pending",
    },
    {
      case: "drops a late estimate of the batch from before the TP order",
      walletEth: CLASSIC_EXECUTION_FEE + 2n * GAS_COST - 1n,
      batchKey: BATCH_WITH_TP,
      estimates: [estimate({ gasCost: 2n * GAS_COST }, { batchKey: BATCH_WITH_TP }), estimate({ gasCost: GAS_COST })],
      expected: "cannot",
    },
    {
      case: "drops the cost of the smaller batch when the estimate of the bigger one fails",
      walletEth: CLASSIC_EXECUTION_FEE,
      batchKey: BATCH_WITH_TP,
      approval: "required",
      estimates: [
        { ...estimate({ gasCost: GAS_COST }, { approval: "required" }), formBatch: { batchKey: BATCH } },
        estimate(undefined, { batchKey: BATCH_WITH_TP, approval: "required" }),
      ],
      expected: "can",
    },
    {
      case: "drops the cost of another account when the estimate fails after an account switch",
      walletEth: CLASSIC_EXECUTION_FEE,
      approval: "required",
      estimates: [
        {
          ...estimate({ gasCost: GAS_COST }, { account: OTHER_ACCOUNT, approval: "required" }),
          formBatch: { account: OTHER_ACCOUNT },
        },
        estimate(undefined, { approval: "required" }),
      ],
      expected: "can",
    },
    {
      case: "drops the cost of another network when the estimate fails after a network switch",
      walletEth: CLASSIC_EXECUTION_FEE,
      approval: "required",
      estimates: [
        {
          ...estimate({ gasCost: GAS_COST }, { chainId: MEGAETH, approval: "required" }),
          formBatch: { chainId: MEGAETH },
        },
        estimate(undefined, { approval: "required" }),
      ],
      expected: "can",
    },
    {
      case: "waits for a new estimate when the estimate fails without a gas price",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [estimate(undefined)],
      expected: "pending",
    },
    {
      // the relay gas limit stands in for a failed or late estimate, so the wallet doesn't wait for the node
      case: "blocks 1 wei short of the Classic fee and the approximate gas when the estimate fails",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST, isApproximate: true })],
      expected: "cannot",
    },
    {
      case: "allows the Classic fee and the approximate gas when the estimate fails",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST,
      estimates: [estimate({ gasCost: GAS_COST, isApproximate: true })],
      expected: "can",
    },
    {
      // the estimate reverts until the pay token is approved
      case: "checks the fees without gas while the pay token waits for approval",
      walletEth: CLASSIC_EXECUTION_FEE,
      approval: "required",
      estimates: [estimate({ gasCost: GAS_COST, isApproximate: true }, { approval: "required" })],
      expected: "can",
    },
    {
      // a rejected permit fails every estimate, and only the send drops it
      case: "checks the fees without gas when the estimate rejects the stored permit",
      walletEth: CLASSIC_EXECUTION_FEE,
      approval: "permit",
      estimates: [estimate(undefined, { approval: "permit", isTokenPermitRejected: true })],
      expected: "can",
    },
    {
      case: "blocks 1 wei short of the approximate gas when the estimate with a valid stored permit fails",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      approval: "permit",
      estimates: [estimate({ gasCost: GAS_COST, isApproximate: true }, { approval: "permit" })],
      expected: "cannot",
    },
    {
      case: "waits for a new estimate once the pay token is approved",
      walletEth: CLASSIC_EXECUTION_FEE,
      approval: "permit",
      estimates: [estimate(undefined, { approval: "required" })],
      expected: "pending",
    },
    {
      case: "waits for the allowance of the pay token",
      walletEth: CLASSIC_EXECUTION_FEE,
      isAllowanceLoading: true,
      estimates: [estimate(undefined, { approval: "required" })],
      expected: "pending",
    },
    {
      case: "keeps the last estimate once the pay token is approved",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST }, { approval: "required" })],
      expected: "cannot",
    },
    {
      case: "needs no estimate below the Classic fee",
      walletEth: CLASSIC_EXECUTION_FEE - 1n,
      estimates: [],
      expected: "cannot",
    },
    {
      case: "needs no estimate while the fee token pays",
      walletEth: CLASSIC_EXECUTION_FEE,
      canPayFee: true,
      estimates: [],
      expected: "can",
    },
    {
      case: "needs no estimate when the fee moved to the pay token",
      walletEth: CLASSIC_EXECUTION_FEE,
      canFallBackToClassic: false,
      estimates: [],
      expected: "can",
    },
    {
      case: "waits for an estimate when a conversion spends the fee token first",
      walletEth: CLASSIC_EXECUTION_FEE,
      canPayFee: true,
      isGasPaymentTokenSpentFirst: true,
      estimates: [],
      expected: "pending",
    },
  ])("$case", ({ walletEth, estimates, canPayFee = false, isGasPaymentTokenSpentFirst = false, ...row }) => {
    const currentBatch = { chainId: ARBITRUM, account: ACCOUNT, batchKey: row.batchKey ?? BATCH };
    const expressParams = makeExpressParams({ isGmxAccount: false, canPay: canPayFee });
    const tokensData = makeTokensData(walletEth);
    const result = getWithWalletClassicTxnCost(
      { expressParams, isLoading: false },
      {
        isNeeded: getIsWalletClassicTxnCostNeeded({
          expressParams,
          tokensData,
          isGasPaymentTokenSpentFirst,
          canFallBackToClassic: row.canFallBackToClassic ?? true,
        }),
        classicTxnCost: estimates.reduce<WalletClassicTxnCost | undefined>(
          (last, { formBatch, ...next }) => getNextWalletClassicTxnCost(last, next, { ...currentBatch, ...formBatch }),
          undefined
        ),
        ...currentBatch,
        approval: row.isAllowanceLoading ? undefined : row.approval ?? "allowance",
        tokenPermitsKey: "",
      }
    );

    expect(
      result.isLoading || !result.expressParams
        ? "pending"
        : getCanWalletPayClassic({ expressParams: result.expressParams, tokensData })
          ? "can"
          : "cannot"
    ).toBe(row.expected);
  });

  it.each([
    { walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n, payer: "gmxAccount" },
    { walletEth: CLASSIC_EXECUTION_FEE + GAS_COST, payer: "wallet" },
  ])(
    "a cancel of wallet orders out of the fee token counts the gas of its Classic send: $payer pays with $walletEth wei of ETH",
    async ({ walletEth, payer }) => {
      const tokensData = makeTokensData(walletEth);

      const result = await estimateWithOtherFeeBalanceFallback({
        isGmxAccount: false,
        canUseOtherBalance: true,
        tokensData,
        estimate: async (isGmxAccount) =>
          isGmxAccount
            ? makeExpressParams({ isGmxAccount: true, canPay: true })
            : withWalletOrdersActionClassicTxnCost(makeExpressParams({ isGmxAccount: false, canPay: false }), {
                tokensData,
                estimateClassicTxnCost: async () => ({ gasCost: GAS_COST }),
              }),
      });

      expect(result.isGmxAccount).toBe(payer === "gmxAccount");
    }
  );

  const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
  const PAY_AMOUNT = 10n ** 7n;

  it.each<{
    case: string;
    allowance: bigint | undefined;
    permitValue?: bigint;
    payAmounts?: Record<string, bigint>;
    expected: WalletClassicTxnApproval;
  }>([
    { case: "needs an approval while the allowance is unknown", allowance: undefined, expected: "required" },
    {
      case: "needs an approval while neither the allowance nor a permit covers the pay amount",
      allowance: PAY_AMOUNT - 1n,
      permitValue: PAY_AMOUNT - 1n,
      expected: "required",
    },
    {
      case: "relies on a stored permit that covers the pay amount",
      allowance: 0n,
      permitValue: PAY_AMOUNT,
      expected: "permit",
    },
    {
      case: "takes the allowance once it covers the pay amount",
      allowance: PAY_AMOUNT,
      permitValue: PAY_AMOUNT,
      expected: "allowance",
    },
    {
      case: "needs no approval to pay with ETH",
      allowance: undefined,
      payAmounts: { [zeroAddress]: PAY_AMOUNT },
      expected: "allowance",
    },
    {
      case: "needs no approval for a batch that pays nothing",
      allowance: undefined,
      payAmounts: {},
      expected: "allowance",
    },
  ])(
    "approval of the Classic send: $case",
    ({ allowance, permitValue, payAmounts = { [USDC]: PAY_AMOUNT }, expected }) => {
      const tokenPermits: SignedTokenPermit[] =
        permitValue === undefined
          ? []
          : [
              {
                token: USDC,
                owner: ACCOUNT,
                spender: "0x7452c558d45f8afC8c83dAe62C3f8A5BE19c71f6",
                value: permitValue,
                deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
                v: 27,
                r: `0x${"11".repeat(32)}`,
                s: `0x${"22".repeat(32)}`,
                onchainParams: { name: "USD Coin", version: "2", nonce: 0n },
              },
            ];

      expect(
        getWalletClassicTxnApproval({
          tokensAllowanceData: allowance === undefined ? undefined : { [USDC]: allowance },
          payAmounts,
          tokenPermits,
        })
      ).toBe(expected);
    }
  );
});
