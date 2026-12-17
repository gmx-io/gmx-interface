import { zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

import type { TokensData } from "domain/tokens";
import { ARBITRUM, MEGAETH, SOURCE_BASE_MAINNET } from "sdk/configs/chainIds";

import {
  estimateWithOtherFeeBalanceFallback,
  getCanWalletPayClassic,
  getFeeBalanceDecision,
  getIsPositionActionGmxAccount,
  getOrdersActionFeeBalance,
} from "../feeBalance";
import type { ExpressTxnParams } from "../types";
import {
  getIsWalletClassicTxnCostNeeded,
  getNextWalletClassicTxnCost,
  getWithWalletClassicTxnCost,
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
  const estimate = (
    cost: WalletClassicTxnCost["cost"],
    account = ACCOUNT,
    isApprovalPending = false,
    batchKey = BATCH
  ) => ({
    chainId: ARBITRUM,
    account,
    batchKey,
    isApprovalPending,
    cost,
  });

  it.each([
    { case: "waits for the first estimate", walletEth: CLASSIC_EXECUTION_FEE, estimates: [], expected: "pending" },
    {
      case: "waits for an estimate of the current account",
      walletEth: ONE_ETH,
      estimates: [estimate({ gasCost: GAS_COST }, OTHER_ACCOUNT)],
      expected: "pending",
    },
    {
      case: "waits for an estimate of the current network",
      walletEth: ONE_ETH,
      estimates: [{ ...estimate({ gasCost: GAS_COST }), chainId: MEGAETH }],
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
      case: "waits for an estimate of the batch once it gains an order",
      walletEth: ONE_ETH,
      batchKey: BATCH_WITH_TP,
      estimates: [estimate({ gasCost: GAS_COST })],
      expected: "pending",
    },
    {
      case: "drops the estimate of the smaller batch when the estimate of the bigger one fails",
      walletEth: CLASSIC_EXECUTION_FEE,
      batchKey: BATCH_WITH_TP,
      estimates: [estimate({ gasCost: GAS_COST }), estimate(undefined, ACCOUNT, false, BATCH_WITH_TP)],
      expected: "can",
    },
    {
      case: "checks the fees without gas when no estimate succeeds",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [estimate(undefined)],
      expected: "can",
    },
    {
      case: "checks the fees without gas when the estimate fails after an account switch",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [estimate({ gasCost: GAS_COST }, OTHER_ACCOUNT), estimate(undefined)],
      expected: "can",
    },
    {
      case: "checks the fees without gas when the estimate fails after a network switch",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [{ ...estimate({ gasCost: GAS_COST }), chainId: MEGAETH }, estimate(undefined)],
      expected: "can",
    },
    {
      // the estimate reverts until the pay token is approved
      case: "checks the fees without gas while the pay token waits for approval",
      walletEth: CLASSIC_EXECUTION_FEE,
      isApprovalPending: true,
      estimates: [estimate(undefined, ACCOUNT, true)],
      expected: "can",
    },
    {
      case: "waits for a new estimate once the pay token is approved",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [estimate(undefined, ACCOUNT, true)],
      expected: "pending",
    },
    {
      case: "checks the fees without gas when the estimate after the approval fails",
      walletEth: CLASSIC_EXECUTION_FEE,
      estimates: [estimate(undefined, ACCOUNT, true), estimate(undefined)],
      expected: "can",
    },
    {
      case: "waits for the allowance of the pay token",
      walletEth: CLASSIC_EXECUTION_FEE,
      isAllowanceLoading: true,
      estimates: [{ ...estimate(undefined), isApprovalPending: undefined }],
      expected: "pending",
    },
    {
      case: "keeps the last estimate once the pay token is approved",
      walletEth: CLASSIC_EXECUTION_FEE + GAS_COST - 1n,
      estimates: [estimate({ gasCost: GAS_COST }, ACCOUNT, true)],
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
      case: "waits for an estimate when a conversion spends the fee token first",
      walletEth: CLASSIC_EXECUTION_FEE,
      canPayFee: true,
      isGasPaymentTokenSpentFirst: true,
      estimates: [],
      expected: "pending",
    },
  ])("$case", ({ walletEth, estimates, canPayFee = false, isGasPaymentTokenSpentFirst = false, ...row }) => {
    const batchKey = row.batchKey ?? BATCH;
    const expressParams = makeExpressParams({ isGmxAccount: false, canPay: canPayFee });
    const tokensData = makeTokensData(walletEth);
    const result = getWithWalletClassicTxnCost(
      { expressParams, isLoading: false },
      {
        isNeeded: getIsWalletClassicTxnCostNeeded({ expressParams, tokensData, isGasPaymentTokenSpentFirst }),
        classicTxnCost: estimates.reduce<WalletClassicTxnCost | undefined>(getNextWalletClassicTxnCost, undefined),
        chainId: ARBITRUM,
        account: ACCOUNT,
        batchKey,
        isApprovalPending: row.isAllowanceLoading ? undefined : row.isApprovalPending ?? false,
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
});
