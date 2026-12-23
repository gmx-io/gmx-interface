import { plural, t } from "@lingui/macro";
import isEqual from "lodash/isEqual";
import noop from "lodash/noop";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useLatest } from "react-use";
import useSWR, { mutate } from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { GmsolMarketsUnavailableError } from "domain/gmsol/markets/gmsolMarketsUnavailable";
import { withGmsolOrderTxnMetrics } from "domain/gmsol/orderTracking/gmsolOrderTxnMetrics";
import { useGmsolOrderTxnCallbacks } from "domain/gmsol/orderTracking/useGmsolOrderTxnCallbacks";
import {
  getIsGmsolOrderSubmitting,
  gmsolOrderSubmitter,
  subscribeToGmsolOrderSubmitter,
  type GmsolSubmissionRequest,
} from "domain/gmsol/transactions/GmsolOrderSubmitter";
import {
  getPendingGmsolSubmission,
  subscribeToPendingGmsolSubmissions,
  type GmsolSubmissionOrigin,
} from "domain/gmsol/transactions/pendingSubmission";
import {
  checkGmsolOrderTxn,
  getUnsentGmsolOrderTxnResult,
  sendGmsolOrderTxn,
  type GmsolOrderStep,
} from "domain/gmsol/transactions/sendGmsolOrderTxn";
import {
  GMSOL_RENT_ACCOUNT_SIZES,
  getGmsolIncreaseSolCosts,
  getGmsolSolFeeBreakdown,
  getGmsolSolReserve,
  getGmsolSwapSolCosts,
  getGmsolWrapSolCosts,
  type GmsolTransactionSolCost,
  type GmsolRentExemptMinimums,
} from "domain/gmsol/transactions/solReserve";
import { fetchGmsolUserExists, getGmsolUserAccountKey } from "domain/gmsol/transactions/userAccount";
import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import { getSolanaBalancesKey } from "domain/gmsol/useGmsolWalletBalances";
import { useSolanaTradingEnabled } from "domain/gmsol/useSolanaTradingEnabled";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import { getOrderStatusTitle } from "domain/synthetics/orders/getOrderStatusTitle";
import { OrderTxnOrigin, type OrderBatch } from "domain/synthetics/orders/orderBatch";
import type { NativeFeeReserveParams, OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { isActiveAttachedTrigger } from "domain/synthetics/sidecarOrders/attachedTriggers";
import { helperToast } from "lib/helperToast";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import type { SolanaBalances } from "lib/solana/balances";
import { fetchSolanaRentExemptMinimums } from "lib/solana/networkCosts";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";
import { getUnsupportedSolanaSignerMessage, useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { convertToUsd } from "sdk/utils/tokens";

import {
  buildGmsolOrderSteps,
  previewGmsolOrderSteps,
  requiresGmsolUpdatePosition,
  type GmsolOrderStepRefusal,
  type GmsolOrderStepsResult,
} from "./buildGmsolOrderSteps";
import { getGmsolOrderStepRefusalMessage } from "./orderStepRefusalMessages";

type Globals = SyntheticsState["globals"];
type OrderGlobals = Pick<
  Globals,
  "marketsInfo" | "positionsInfo" | "ordersInfo" | "closedMarkets" | "feeDiscountFactor" | "feeDiscountError"
> & { tokensDataResult: Pick<Globals["tokensDataResult"], "tokensData"> };
type Balances = {
  data: SolanaBalances | undefined;
  initializedTokenMints: readonly string[] | undefined;
  isLoading: boolean;
  error: Error | undefined;
};

const reportCallbackError = reportHandledRejection("solana.orderCallback");

// The lease survives a route remount; the Pay controls do not. Keep only the mounted provider's registrations.
type PayControls = { session: ActiveSolanaSession; byOrigin: Map<GmsolSubmissionOrigin, () => boolean> };
let mountedPayControls: PayControls | undefined;
const subscribeToSession = (listener: () => void) => solanaActiveSession.subscribe(listener);
const subscribeToPendingSubmission = (listener: () => void) => {
  const stopSubmitter = subscribeToGmsolOrderSubmitter(listener);
  const stopStorage = subscribeToPendingGmsolSubmissions(listener);
  return () => {
    stopSubmitter();
    stopStorage();
  };
};
const getActiveSession = () => solanaActiveSession.getSession();

function blocksMarket(error: Error | undefined, marketAddress: string | undefined) {
  return (
    error !== undefined &&
    (!(error instanceof GmsolMarketsUnavailableError) ||
      error.reason !== "coverage" ||
      (marketAddress !== undefined && error.marketAddresses.includes(marketAddress)))
  );
}

type SwapWallet = {
  // Undefined while unknown; do not treat unavailable lookups as confirmed missing accounts.
  tokenMints: readonly string[] | undefined;
  hasUser: boolean | undefined;
};

function getSwapMint(tokenAddress: string) {
  return tokenAddress === GMSOL_NATIVE_TOKEN.address ? GMSOL_NATIVE_TOKEN.wrappedAddress : tokenAddress;
}

// The Max reserve and the network fee preview must price the same transactions.
function getActionSolCosts(
  { action, marketInfo, hasPosition, sidecarEntries, payTokenAddress, swapTokenAddresses }: NativeFeeReserveParams,
  {
    tokenMints,
    hasUser,
  }: {
    // Undefined charges every wallet token account the action may create.
    tokenMints: readonly string[] | undefined;
    hasUser: boolean;
  }
): GmsolTransactionSolCost[] {
  const getMissingCount = (mints: readonly string[] | undefined) =>
    tokenMints && mints ? new Set(mints.filter((mint) => !tokenMints.includes(mint))).size : undefined;

  if (action === "wrap") {
    return getGmsolWrapSolCosts({
      hasWrappedTokenAccount: tokenMints?.includes(GMSOL_NATIVE_TOKEN.wrappedAddress) ?? false,
    });
  }
  if (action === "swap") {
    // Native SOL is held in the wallet's WSOL account.
    return getGmsolSwapSolCosts({
      hasUser,
      missingWalletTokenAccounts: getMissingCount(swapTokenAddresses?.map(getSwapMint)),
    });
  }
  const marketMints = marketInfo && new Set([marketInfo.longTokenAddress, marketInfo.shortTokenAddress]);
  const payMint = payTokenAddress === undefined ? undefined : getSwapMint(payTokenAddress);
  const extraPayMint = payMint && marketMints && !marketMints.has(payMint) ? payMint : undefined;
  return getGmsolIncreaseSolCosts({
    orderCount: sidecarEntries.reduce((count, entry) => (isActiveAttachedTrigger(entry) ? count + 1 : count), 1),
    isPureMarket: marketMints?.size === 1,
    hasPosition,
    userAccountRentNeeded: !hasPosition && !hasUser,
    missingWalletTokenAccounts: getMissingCount(
      marketMints && [...marketMints, ...(extraPayMint ? [extraPayMint] : [])]
    ),
    extraPayTokenEscrows: extraPayMint ? 1 : 0,
  });
}

function getPlanError({
  plan,
  orderBatch,
  balance,
  wallet,
  rent,
  rentError,
  balanceError,
}: {
  plan: GmsolOrderStepsResult;
  orderBatch: OrderBatch;
  balance: bigint | undefined;
  wallet: SwapWallet;
  rent: GmsolRentExemptMinimums | undefined;
  rentError: unknown;
  balanceError: unknown;
}) {
  const refusal = plan.refusals[0];
  if (refusal && (orderBatch.origin !== OrderTxnOrigin.Cancel || !plan.steps.length)) {
    return getGmsolOrderStepRefusalMessage(refusal.reason);
  }
  if (!plan.steps.length) return t`Unable to prepare order`;

  const action = plan.steps[0].action;
  if (action.type === "wrap") {
    if (balance === undefined) return undefined;
    const { tokenMints } = wallet;
    const reserve =
      rent && tokenMints
        ? getGmsolSolReserve(
            getGmsolWrapSolCosts({ hasWrappedTokenAccount: tokenMints.includes(GMSOL_NATIVE_TOKEN.wrappedAddress) }),
            rent
          )
        : undefined;
    if (reserve !== undefined && action.lamports + reserve > balance) {
      const tokenSymbol = GMSOL_NATIVE_TOKEN.symbol;
      return t`Insufficient ${tokenSymbol} in your wallet for gas.`;
    }
    return undefined;
  }
  if (action.type !== "create") return undefined;
  const primary = action.orders[0];
  if (!primary?.payWithNativeSol) return undefined;
  if (orderBatch.origin === OrderTxnOrigin.EditCollateral) {
    if (rentError) return t`Network fee unavailable`;
    if (balanceError) return t`Unable to load trading data`;
    if (rent === undefined || balance === undefined) return t`Loading...`;
  }
  // The Max reserve is an upper bound. Only the actual message simulation may reject its funding.
  return undefined;
}

function showSkippedOrders(refusals: GmsolOrderStepRefusal[], count: number) {
  const ordersText = plural(count, { one: "Order", other: "# Orders" });
  helperToast.error(
    <>
      {count > 0 && <div>{t`${ordersText} canceled`}</div>}
      {refusals.map(({ entry, reason: refusalReason, title: orderTitle, orderKey }) => {
        const title = orderTitle ? getOrderStatusTitle(orderTitle) : orderKey ?? getOrderStatusTitle(undefined);
        const reason = getGmsolOrderStepRefusalMessage(refusalReason);
        return <div key={`${entry.list}:${entry.index}`}>{t`Not sent: ${title}. ${reason}`}</div>;
      })}
    </>
  );
}

export function GmsolOrderTxnSenderProvider({
  globals,
  balances,
  selectedMarketAddress,
  tradeboxIsMarket,
  recoverPendingOnConnect = false,
  children,
}: {
  globals: OrderGlobals;
  balances: Balances;
  selectedMarketAddress: string | undefined;
  tradeboxIsMarket: boolean;
  recoverPendingOnConnect?: boolean;
  children: ReactNode;
}) {
  const wallet = useSolanaWalletSession();
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const holder = useSyncExternalStore(subscribeToGmsolOrderSubmitter, () => gmsolOrderSubmitter.getHolder());
  const hasPendingSubmission = useSyncExternalStore(subscribeToPendingSubmission, () =>
    Boolean(wallet.address && getPendingGmsolSubmission(wallet.address))
  );
  const acquire = useCallback(
    ({ owner, holder }: GmsolSubmissionRequest) => {
      if (owner !== wallet.address || (holder === "send" && !sdk)) return undefined;
      return gmsolOrderSubmitter.acquire({
        owner,
        holder,
        onConfirmed: async ({ owner, slot }) => {
          const balances = Promise.all([
            mutate(getSolanaBalancesKey(SOLANA_NETWORK_ID, owner)),
            mutate(getGmsolUserAccountKey(owner)),
          ]);
          // A check needs only the owner. Its result keeps refresh failures separate from confirmation.
          if (!sdk) {
            await balances;
            throw new Error("Cannot refresh Solana account data without the API SDK");
          }
          await Promise.all([balances, refreshGmsolAccountDataAfterTransaction({ sdk, owner, slot })]);
        },
      });
    },
    [sdk, wallet.address]
  );
  const hasSigningWallet = Boolean(wallet.address && wallet.signTransaction);
  const trading = useSolanaTradingEnabled({ enabled: hasSigningWallet });
  const hasOutdatedUi = useHasOutdatedUi();
  const rent = useSWR(
    ["gmsolRentExemptMinimums"],
    () => fetchSolanaRentExemptMinimums(GMSOL_RENT_ACCOUNT_SIZES),
    { onErrorRetry: retryAtRefreshCadence }
  );

  const userAccount = useSWR(
    hasSigningWallet && wallet.address ? getGmsolUserAccountKey(wallet.address) : null,
    ([, owner]) => fetchGmsolUserExists(owner),
    { onErrorRetry: retryAtRefreshCadence }
  );
  const swapWallet = useMemo<SwapWallet>(
    () => ({
      tokenMints: balances.error ? undefined : balances.initializedTokenMints,
      hasUser: userAccount.error ? undefined : userAccount.data,
    }),
    [balances.error, balances.initializedTokenMints, userAccount.data, userAccount.error]
  );

  let readinessError: string | undefined;
  if (hasOutdatedUi) readinessError = t`Page outdated. Refresh`;
  else if (wallet.isRestoring) readinessError = t`Connecting wallet...`;
  else if (wallet.address) {
    if (!hasSigningWallet) readinessError = getUnsupportedSolanaSignerMessage();
    else if (trading.isLoading) readinessError = t`Loading...`;
    else if (!trading.isSolanaTradingEnabled) readinessError = t`Solana trading is unavailable`;
  }

  const owner = wallet.address;
  const activeSession = useSyncExternalStore(subscribeToSession, getActiveSession);
  const paySession = activeSession?.owner === owner ? activeSession : undefined;
  const payControls = useMemo<PayControls | undefined>(
    () => paySession && { session: paySession, byOrigin: new Map() },
    [paySession]
  );
  useLayoutEffect(() => {
    // Child layout effects fill this mount's private map before the parent publishes it.
    mountedPayControls = payControls;
    return () => {
      if (mountedPayControls === payControls) mountedPayControls = undefined;
      payControls?.byOrigin.clear();
    };
  }, [payControls]);
  const registerNativePayWrapped = useCallback<OrderTxnSender["registerNativePayWrapped"]>(
    ({ origin, onNativePayWrapped }) => {
      if (!payControls || !solanaActiveSession.getIsCurrent(payControls.session)) {
        return noop;
      }
      // A retained registrar can only write its own map, never the replacement mount's.
      const { byOrigin } = payControls;
      // Old cleanup must not remove a replacement, even when both registered the same callback.
      const invoke = () => onNativePayWrapped();
      byOrigin.set(origin, invoke);
      return () => {
        if (byOrigin.get(origin) === invoke) byOrigin.delete(origin);
      };
    },
    [payControls]
  );
  const onNativePayWrapped = useCallback(
    (origin: GmsolSubmissionOrigin | undefined) => {
      const mounted = mountedPayControls;
      if (!origin || !mounted || mounted.session !== paySession || !solanaActiveSession.getIsCurrent(mounted.session)) {
        return false;
      }
      return mounted.byOrigin.get(origin)?.() ?? false;
    },
    [paySession]
  );
  const notify = useGmsolOrderTxnCallbacks({ onNativePayWrapped });
  const { marketsInfo, positionsInfo, ordersInfo, closedMarkets, feeDiscountFactor, feeDiscountError } = globals;
  const { marketsInfoData } = marketsInfo;
  const { positionsInfoData } = positionsInfo;
  const { ordersInfoData } = ordersInfo;
  const { tokensData } = globals.tokensDataResult;
  const { data: rentData, error: rentError } = rent;
  const balance = balances.data?.[NATIVE_TOKEN_ADDRESS];
  const isTradeDataLoading =
    positionsInfo.isSyncing ||
    ordersInfo.isSyncing ||
    balances.isLoading ||
    !balances.data ||
    positionsInfo.isLoading ||
    ordersInfo.isLoading ||
    (feeDiscountFactor === undefined && !feeDiscountError);

  const getTradeDataError = useCallback(
    (orderBatch: OrderBatch | undefined) => {
      const primary = orderBatch?.createOrderParams[0];
      const marketAddress = primary && "marketAddress" in primary ? primary.marketAddress : selectedMarketAddress;
      // A coverage gap blocks only the markets it names, including a selection which has lost its marketInfo.
      const blocked = [marketsInfo.error, positionsInfo.error, ordersInfo.error, balances.error].some((error) =>
        blocksMarket(error, marketAddress)
      );
      if (blocked) return t`Unable to load trading data`;
      return isTradeDataLoading ? t`Loading...` : undefined;
    },
    [
      balances.error,
      isTradeDataLoading,
      marketsInfo.error,
      ordersInfo.error,
      positionsInfo.error,
      selectedMarketAddress,
    ]
  );
  const waitingForPositions = !positionsInfoData || positionsInfo.isLoading || positionsInfo.isSyncing;
  const waitingForOrders = !ordersInfoData || ordersInfo.isLoading || ordersInfo.isSyncing;
  const getAccountDataError = useCallback(
    (marketAddress: string | undefined, source: "positions" | "orders" | "both") => {
      const positions = source !== "orders";
      const orders = source !== "positions";
      if (
        (positions && blocksMarket(positionsInfo.error, marketAddress)) ||
        (orders && blocksMarket(ordersInfo.error, marketAddress))
      ) {
        return t`Unable to load trading data`;
      }
      if ((positions && waitingForPositions) || (orders && waitingForOrders)) return t`Loading...`;
      return undefined;
    },
    [ordersInfo.error, positionsInfo.error, waitingForOrders, waitingForPositions]
  );
  const getOrderDataError = useCallback(
    (orderBatch: OrderBatch | undefined, requiresSettledTradeData: boolean) => {
      switch (orderBatch?.origin) {
        case OrderTxnOrigin.Triggers: {
          const key = orderBatch.target.positionKey;
          const position = key ? positionsInfoData?.[key] : undefined;
          return (
            getAccountDataError(position?.marketAddress, "both") ??
            (!position || position.account !== owner ? getGmsolOrderStepRefusalMessage("position") : undefined)
          );
        }
        case OrderTxnOrigin.Close:
        case OrderTxnOrigin.EditCollateral: {
          const primary = orderBatch.createOrderParams[0];
          return getAccountDataError(
            primary && "marketAddress" in primary ? primary.marketAddress : undefined,
            "positions"
          );
        }
        case OrderTxnOrigin.Update: {
          const update = orderBatch.updateOrderParams[0];
          return getAccountDataError(
            update && ordersInfoData?.[update.orderKey]?.marketAddress,
            update && requiresGmsolUpdatePosition(update) ? "both" : "orders"
          );
        }
        case OrderTxnOrigin.Cancel:
          // A failed account read blocks the batch. A failed enrichment may still leave fresh, cancelable rows.
          if (!ordersInfo.freshOrdersInfoData && ordersInfo.error) return t`Unable to load trading data`;
          return !ordersInfo.freshOrdersInfoData || waitingForOrders ? t`Loading...` : undefined;
        default:
          return requiresSettledTradeData ? getTradeDataError(orderBatch) : undefined;
      }
    },
    [
      getAccountDataError,
      getTradeDataError,
      ordersInfo.error,
      ordersInfo.freshOrdersInfoData,
      ordersInfoData,
      owner,
      positionsInfoData,
      waitingForOrders,
    ]
  );
  const prepare = useCallback(
    (orderBatch: OrderBatch, session: ActiveSolanaSession, buildPlan = buildGmsolOrderSteps) => {
      const plan = buildPlan({
        orderBatch,
        session,
        marketsInfoData,
        positionsInfoData,
        ordersInfoData,
        freshOrdersInfoData: ordersInfo.freshOrdersInfoData,
        tokensData,
        closedMarkets,
      });
      const error = getPlanError({
        plan,
        orderBatch,
        balance,
        wallet: swapWallet,
        rent: rentData,
        rentError,
        balanceError: balances.error,
      });
      return { plan, error };
    },
    [
      balance,
      swapWallet,
      closedMarkets,
      marketsInfoData,
      ordersInfoData,
      positionsInfoData,
      rentData,
      rentError,
      balances.error,
      tokensData,
      ordersInfo.freshOrdersInfoData,
    ]
  );
  const current = useLatest({
    owner,
    readinessError,
    prepare,
    getOrderDataError,
    getAccountDataError,
    tradeboxIsMarket,
  });

  const getSubmission = useCallback(
    ({ origin, target }: { origin: GmsolSubmissionOrigin; target: OrderBatch["target"] }, callback = notify) => ({
      origin,
      target,
      acquire,
      callback,
      onCallbackError: reportCallbackError,
      // Only a TradeBox check inferred execution tracking before it was recorded on submissions.
      legacyTrackExecution: origin === OrderTxnOrigin.Tradebox && current.current.tradeboxIsMarket,
    }),
    [acquire, current, notify]
  );

  const check = useCallback<NonNullable<OrderTxnSender["pendingSubmission"]>["check"]>(
    (params) =>
      owner && solanaActiveSession.getSession()?.owner === owner
        ? checkGmsolOrderTxn({ ...getSubmission(params), onPartialConfirm: params.onPartialConfirm })
        : Promise.resolve(false),
    [getSubmission, owner]
  );
  const isWalletReady = Boolean(owner && !wallet.isRestoring);
  const recoveredSession = useRef<ActiveSolanaSession>();
  useEffect(() => {
    if (
      !recoverPendingOnConnect ||
      !isWalletReady ||
      !owner ||
      activeSession?.owner !== owner ||
      !solanaActiveSession.getIsCurrent(activeSession) ||
      recoveredSession.current === activeSession
    ) {
      return;
    }
    recoveredSession.current = activeSession;
    void checkGmsolOrderTxn({ automatic: true, acquire, callback: notify, onCallbackError: reportCallbackError }).catch(
      reportCallbackError
    );
  }, [activeSession, acquire, isWalletReady, notify, owner, recoverPendingOnConnect]);

  const signer = wallet.signTransaction;
  const authority = useMemo(
    () => ({ session: activeSession, signer, owner, ready: isWalletReady, retired: false }),
    [activeSession, isWalletReady, owner, signer]
  );
  useLayoutEffect(() => {
    authority.retired = false;
    return () => {
      authority.retired = true;
    };
  }, [authority]);
  const sendOrderTxn = useCallback<OrderTxnSender["sendOrderTxn"]>(
    async ({ orderBatch, isGmxAccount, tokenPermits, walletCallsBatch, callback }) => {
      if (callback?.network === "evm") throw new Error("Order callback belongs to another network");
      if (isGmxAccount) throw new Error(t`Select wallet balance to trade on Solana`);
      if (walletCallsBatch !== undefined) throw new Error("Wallet call batches are not supported on Solana");
      if (tokenPermits?.length) throw new Error("Token permits are not supported on Solana");
      if (getIsGmsolOrderSubmitting()) return getUnsentGmsolOrderTxnResult();

      const { origin } = orderBatch;
      const session = solanaActiveSession.getSession();
      if (!session || session.owner !== owner || owner !== current.current.owner) {
        if (!session) helperToast.error(current.current.readinessError ?? t`Connect wallet`);
        return getUnsentGmsolOrderTxnResult();
      }
      const submission = getSubmission(orderBatch, callback?.callback);
      if (hasPendingSubmission || getPendingGmsolSubmission(session.owner)) {
        await checkGmsolOrderTxn(submission);
        return getUnsentGmsolOrderTxnResult();
      }
      const canSend = (step?: GmsolOrderStep) => {
        const latest = current.current;
        if (
          authority.retired ||
          authority.session !== session ||
          !solanaActiveSession.getIsCurrent(session) ||
          latest.owner !== session.owner
        ) {
          return false;
        }
        let error = latest.readinessError ?? latest.getOrderDataError(orderBatch, origin === OrderTxnOrigin.Tradebox);
        if (!error && step?.action.type === "update") {
          // Revalidate this entry, not earlier confirmed changes that are now expected to differ.
          const update = orderBatch.updateOrderParams[step.entries[0].index];
          const intent = { ...orderBatch, updateOrderParams: [update], createOrderParams: [], cancelOrderParams: [] };
          const checked = latest.prepare(intent, session, previewGmsolOrderSteps);
          error = checked.error;
          if (!error && !isEqual(checked.plan.steps[0]?.action, step.action)) {
            error = getGmsolOrderStepRefusalMessage("orderChanged");
          }
        }
        if (error) helperToast.error(error);
        return !error;
      };
      if (!canSend()) return getUnsentGmsolOrderTxnResult();
      const { plan, error } = current.current.prepare(orderBatch, session);
      const { steps, refusals } = plan;
      if (error) {
        if (origin === OrderTxnOrigin.Cancel && refusals.length) showSkippedOrders(refusals, 0);
        else helperToast.error(error);
        return getUnsentGmsolOrderTxnResult();
      }
      // Revalidate the original intent after each wallet prompt, never a later mutation of the form's params.
      if (orderBatch.updateOrderParams.length || origin === OrderTxnOrigin.Cancel) {
        orderBatch = structuredClone(orderBatch);
      }
      const skippedCancels = origin === OrderTxnOrigin.Cancel ? [...refusals] : undefined;
      const shouldSkipStep =
        skippedCancels &&
        ((step: GmsolOrderStep) => {
          const [entry] = step.entries;
          const cancel = orderBatch.cancelOrderParams[entry.index];
          const { plan: checked } = current.current.prepare(
            { ...orderBatch, cancelOrderParams: [cancel] },
            session,
            previewGmsolOrderSteps
          );
          const refusal = checked.refusals[0];
          if (!refusal && isEqual(checked.steps[0]?.action, step.action)) return false;
          skippedCancels.push({
            entry,
            orderKey: cancel.orderKey,
            title: step.titles[0],
            reason: refusal?.reason ?? "orderChanged",
          });
          return true;
        });

      const entryCount =
        orderBatch.createOrderParams.length + orderBatch.updateOrderParams.length + orderBatch.cancelOrderParams.length;
      const result = await sendGmsolOrderTxn({
        ...submission,
        steps,
        updateOrderParams: orderBatch.updateOrderParams,
        entryCount,
        canSend,
        shouldSkipStep,
      });
      // A failure or reconciliation has its own toast. Name skipped cancels last only after all sendable ones confirmed.
      if (
        skippedCancels?.length &&
        solanaActiveSession.getIsCurrent(session) &&
        result.sentEntries.length === entryCount - skippedCancels.length
      ) {
        showSkippedOrders(skippedCancels, result.sentEntries.length);
      }
      return result;
    },
    [authority, current, getSubmission, hasPendingSubmission, owner]
  );

  const sender = useMemo(
    (): OrderTxnSender => ({
      isWalletReady,
      isWalletOwner: (account) =>
        Boolean(
          account &&
            authority.ready &&
            !authority.retired &&
            account === authority.owner &&
            authority.session?.owner === account &&
            solanaActiveSession.getIsCurrent(authority.session) &&
            authority.signer &&
            solanaActiveSession.getSigner() === authority.signer
        ),
      blockingError: readinessError ? { buttonErrorMessage: readinessError } : {},
      busyReason: holder === "send" ? t`Another order request is in progress. Check your wallet` : undefined,
      pendingSubmission:
        hasPendingSubmission || holder === "check" ? { isChecking: holder === "check", check } : undefined,
      getTriggerOrdersError: (marketAddress) => current.current.getAccountDataError(marketAddress, "both"),
      getOrderBatchError: ({ orderBatch, isGmxAccount, requiresSettledTradeData }) => {
        if (isGmxAccount)
          return { phase: "prerequisite", buttonErrorMessage: t`Select wallet balance to trade on Solana` };
        const dataError = owner ? getOrderDataError(orderBatch, requiresSettledTradeData) : undefined;
        if (dataError) return { phase: "prerequisite", buttonErrorMessage: dataError };
        const session = solanaActiveSession.getSession();
        if (!session || session.owner !== owner || !orderBatch) {
          return { buttonErrorMessage: t`Unable to prepare order` };
        }
        const { error } = prepare(orderBatch, session, previewGmsolOrderSteps);
        return error ? { buttonErrorMessage: error } : {};
      },
      getIsOrderBatchSendable: (orderBatch) => {
        if (!orderBatch || !isWalletReady || !owner || solanaActiveSession.getSession()?.owner !== owner) return false;
        return Boolean(hasPendingSubmission || solanaActiveSession.getSigner() || getPendingGmsolSubmission(owner));
      },
      getNativeFeeReserve: (params) => {
        const needsUser = params.action === "swap" || (params.action === "increase" && !params.hasPosition);
        const hasUser = needsUser ? swapWallet.hasUser : false;
        const { tokenMints } = swapWallet;
        return {
          amount:
            rentData && tokenMints && hasUser !== undefined
              ? getGmsolSolReserve(getActionSolCosts(params, { tokenMints, hasUser }), rentData)
              : undefined,
          isUnavailable:
            rentError !== undefined || balances.error !== undefined || (needsUser && userAccount.error !== undefined),
        };
      },
      getNativeNetworkFeeEstimate: (params) => {
        const { action, marketInfo, hasPosition } = params;
        // Without a wallet, the preview charges every account it cannot look up.
        const tokenMints = owner ? swapWallet.tokenMints : undefined;
        const needsUser = Boolean(hasSigningWallet && owner) && (action === "swap" || !hasPosition);
        const hasUser = needsUser ? swapWallet.hasUser : false;
        const solToken = tokensData?.[NATIVE_TOKEN_ADDRESS];
        const solPrice = solToken?.prices.minPrice;

        if (
          rentError !== undefined ||
          (owner && balances.error !== undefined) ||
          (needsUser && userAccount.error !== undefined) ||
          (action === "increase" && !marketInfo && marketsInfo.error !== undefined) ||
          (tokensData !== undefined && (solPrice === undefined || solPrice <= 0n))
        ) {
          return { estimate: undefined, isLoading: false, isUnavailable: true };
        }
        if (
          rentData === undefined ||
          !solToken ||
          solPrice === undefined ||
          (action === "increase" && !marketInfo && marketsInfo.isLoading) ||
          (owner && tokenMints === undefined) ||
          hasUser === undefined
        ) {
          return { estimate: undefined, isLoading: true, isUnavailable: false };
        }

        const { networkFeeLamports, keeperFeeLamports, refundableRentLamports, persistentRentLamports } =
          getGmsolSolFeeBreakdown(getActionSolCosts(params, { tokenMints, hasUser }), rentData);
        const totalFeeAmount = networkFeeLamports + keeperFeeLamports + persistentRentLamports;
        // Every input is defined here, so the conversion always returns a value.
        const toUsd = (lamports: bigint) => convertToUsd(lamports, solToken.decimals, solPrice)!;
        return {
          estimate: {
            decimals: solToken.decimals,
            symbol: solToken.symbol,
            totalFeeAmount,
            totalFeeUsd: toUsd(totalFeeAmount),
            networkFeeAmount: networkFeeLamports,
            networkFeeUsd: toUsd(networkFeeLamports),
            keeperFeeAmount: keeperFeeLamports,
            keeperFeeUsd: toUsd(keeperFeeLamports),
            persistentRentAmount: persistentRentLamports,
            persistentRentUsd: toUsd(persistentRentLamports),
            refundableRentAmount: refundableRentLamports,
            refundableRentUsd: toUsd(refundableRentLamports),
          },
          isLoading: false,
          isUnavailable: false,
        };
      },
      registerNativePayWrapped,
      makeOrderTxnCallback: ({ metricId }) => ({
        network: "solana",
        callback: withGmsolOrderTxnMetrics(notify, metricId),
      }),
      sendOrderTxn,
    }),
    [
      authority,
      check,
      current,
      getOrderDataError,
      hasPendingSubmission,
      hasSigningWallet,
      holder,
      isWalletReady,
      marketsInfo.error,
      marketsInfo.isLoading,
      notify,
      owner,
      prepare,
      readinessError,
      registerNativePayWrapped,
      rentData,
      rentError,
      balances.error,
      swapWallet,
      tokensData,
      userAccount.error,
      sendOrderTxn,
    ]
  );
  return <SolanaOrderTxnSenderContext.Provider value={sender}>{children}</SolanaOrderTxnSenderContext.Provider>;
}
