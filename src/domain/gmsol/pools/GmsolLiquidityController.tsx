import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { getExcessiveExecutionFee } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import {
  selectPoolsDetailsWithdrawalMarketTokensData,
  selectPoolsDetailsFirstTokenAddress,
  selectPoolsDetailsFirstTokenInputValue,
  selectPoolsDetailsSecondTokenInputValue,
  selectPoolsDetailsMarketOrGlvTokenInputValue,
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsOperation,
  selectPoolsDetailsMode,
  selectPoolsDetailsSetFirstTokenAddress,
  selectPoolsDetailsSetFirstTokenInputValue,
  selectPoolsDetailsSetSecondTokenInputValue,
  selectPoolsDetailsSetMarketOrGlvTokenInputValue,
  selectPoolsDetailsSetMode,
  selectPoolsDetailsSelectedMarketAddressForGlv,
  selectPoolsDetailsSetSelectedMarketAddressForGlv,
  selectPoolsDetailsSetGlvOrMarketAddress,
} from "context/PoolsDetailsContext/selectors";
import {
  selectTokensData,
  selectGlvAndMarketsInfoData,
  selectDepositMarketTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type {
  PoolLiquidityControllerProps,
  PoolLiquidityField,
  PoolLiquidityFormState,
} from "domain/gmsol/pools/poolLiquidityForm";
import { getMarketIndexName } from "domain/synthetics/markets";
import { isGlvInfo } from "domain/synthetics/markets/glv";
import { getLpDepositSlippageAmount } from "domain/synthetics/markets/lpMinOutput";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { convertToUsd, getMidPrice } from "domain/synthetics/tokens";
import type { TokenData } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { expandDecimals, formatAmountFree, parseValue } from "lib/numbers";
import { solanaActiveSession } from "lib/solana/activeSession";
import { solanaSubmissionGate } from "lib/solana/submissionGate";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

import { useSolanaTradingEnabled } from "../useSolanaTradingEnabled";
import { useGmsolPools } from "./GmsolPoolsContext";
import { WRAPPED_SOL_MINT } from "./liquidityAddresses";
import { getGmsolLiquidityDisplay } from "./liquidityDisplay";
import { getGmsolLiquidityErrorMessage } from "./liquidityErrorMessage";
import { getGmsolDepositAmounts, getGmsolLiquidityQuoteAmounts } from "./liquidityFormAmounts";
import { liquidityOperations } from "./liquidityOperations";
import { prepareGmsolLiquidityTransactions } from "./prepareLiquidityTransactions";
import { getGmsolShiftTargets } from "./shiftMarkets";
import type { GmsolLiquidityInput } from "./simulateLiquidity";
import { useGmsolLiquidityNetworkFee } from "./useGmsolLiquidityNetworkFee";
import { useGmsolLiquidityQuote } from "./useGmsolLiquidityQuote";

type Prepared = Awaited<ReturnType<typeof prepareGmsolLiquidityTransactions>>;

export default function GmsolLiquidityController({ children }: PoolLiquidityControllerProps) {
  const pools = useGmsolPools();
  const wallet = useSolanaWalletSession();
  const { networkId } = useChainId();
  const [slippage, setSlippage] = useState(() => getLpDepositSlippageAmount(undefined));
  const { isSolanaTradingEnabled } = useSolanaTradingEnabled({ enabled: true });
  const tokens = useSelector(selectTokensData);
  const marketsInfo = useSelector(selectGlvAndMarketsInfoData);
  const depositTokens = useSelector(selectDepositMarketTokensData);
  const withdrawalTokens = useSelector(selectPoolsDetailsWithdrawalMarketTokensData);
  const poolAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const operation = useSelector(selectPoolsDetailsOperation);
  const selectedMode = useSelector(selectPoolsDetailsMode);
  const setMode = useSelector(selectPoolsDetailsSetMode);
  const firstAddress = useSelector(selectPoolsDetailsFirstTokenAddress);
  // The shared form state still uses the EVM address alias; this adapter supplies validated Solana options.
  const setPayTokenAddress = (address: string) => {
    setFirstAddress(address as Parameters<typeof setFirstAddress>[0]);
    setFirstValue("");
  };
  const firstValue = useSelector(selectPoolsDetailsFirstTokenInputValue);
  const secondValue = useSelector(selectPoolsDetailsSecondTokenInputValue);
  const lpValue = useSelector(selectPoolsDetailsMarketOrGlvTokenInputValue);
  const setFirstAddress = useSelector(selectPoolsDetailsSetFirstTokenAddress);
  const setFirstValue = useSelector(selectPoolsDetailsSetFirstTokenInputValue);
  const setSecondValue = useSelector(selectPoolsDetailsSetSecondTokenInputValue);
  const setLpValue = useSelector(selectPoolsDetailsSetMarketOrGlvTokenInputValue);
  const selectedMarket = useSelector(selectPoolsDetailsSelectedMarketAddressForGlv);
  const setMarket = useSelector(selectPoolsDetailsSetSelectedMarketAddressForGlv);
  const setPool = useSelector(selectPoolsDetailsSetGlvOrMarketAddress);
  useEffect(() => {
    setFirstValue("");
    setSecondValue("");
    setLpValue("");
  }, [operation, setFirstValue, setSecondValue, setLpValue]);
  const [shiftTarget, setShiftTarget] = useState<string>();
  const [receiveNativeSol, setReceiveNativeSol] = useState(true);
  const [stage, setStage] = useState<PoolLiquidityFormState["stage"]>("idle");
  const [error, setError] = useState<string>();
  const [prepared, setPrepared] = useState<{
    plan: Prepared;
    intent: string;
    session: ReturnType<typeof solanaActiveSession.getSession>;
  }>();
  const operationState = useSyncExternalStore(
    (listener) => liquidityOperations.subscribe(listener),
    () => liquidityOperations.get(wallet.address)
  );
  const submission = operationState.submission;
  const isUnrelatedTerminal =
    (operationState.stage === "completed" || operationState.stage === "cancelled") &&
    (operationState.terminalIdentity?.glv ?? operationState.terminalIdentity?.market) !== poolAddress;
  const sharedBusy = useSyncExternalStore(
    (listener) => solanaSubmissionGate.subscribe(listener),
    () => solanaSubmissionGate.getIsSubmitting()
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const poolInfo = poolAddress ? marketsInfo?.[poolAddress] : undefined;
  const isPoolAccountsSyncing = Boolean(poolAddress && pools.syncingPoolAddresses?.has(poolAddress));
  const isGlv = isGlvInfo(poolInfo) || (isPoolAccountsSyncing && GMSOL_GLVS.some((glv) => glv.address === poolAddress));
  const shiftTargets =
    !isGlv && poolAddress
      ? getGmsolShiftTargets(poolAddress).filter((target) => {
          const info = marketsInfo?.[target.marketTokenAddress];
          return info && !info.isDisabled && depositTokens?.[target.marketTokenAddress];
        })
      : [];
  const toMarketAddress = shiftTargets.some((target) => target.marketTokenAddress === shiftTarget)
    ? shiftTarget
    : shiftTargets[0]?.marketTokenAddress;
  const toToken = toMarketAddress ? depositTokens?.[toMarketAddress] : undefined;
  const glv = isGlv ? pools.glvAccounts?.find((entry) => entry.address === poolAddress) : undefined;
  const eligible = glv?.markets.filter((entry) => operation !== Operation.Deposit || entry.isDepositAllowed) ?? [];
  const marketAddress = isGlv
    ? eligible.some((entry) => entry.address === selectedMarket)
      ? selectedMarket
      : eligible[0]?.address
    : poolAddress;
  const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === marketAddress);
  const supportsPair = Boolean(market && market.longTokenAddress !== market.shortTokenAddress);
  const mode = supportsPair ? selectedMode : Mode.Single;
  useEffect(() => {
    if (market && !supportsPair && selectedMode === Mode.Pair) {
      setMode(Mode.Single);
      setSecondValue("");
    }
  }, [market, supportsPair, selectedMode, setMode, setSecondValue]);
  const long = market && tokens?.[market.longTokenAddress];
  const short = market && tokens?.[market.shortTokenAddress];
  const native = tokens?.[NATIVE_TOKEN_ADDRESS];
  const lp = poolAddress
    ? (operation === Operation.Deposit ? depositTokens : withdrawalTokens)?.[poolAddress]
    : undefined;
  const gm = marketAddress ? depositTokens?.[marketAddress] : undefined;
  const options = useMemo(() => {
    const result = [
      short,
      long,
      long?.address === WRAPPED_SOL_MINT || short?.address === WRAPPED_SOL_MINT ? native : undefined,
      isGlv ? gm : undefined,
    ].filter((token): token is TokenData => Boolean(token));
    return [...new Map(result.map((token) => [token.address, token])).values()];
  }, [short, long, native, isGlv, gm]);
  const first =
    mode === Mode.Pair
      ? firstAddress === NATIVE_TOKEN_ADDRESS && long?.address === WRAPPED_SOL_MINT
        ? native
        : long
      : options.find((entry) => entry.address === firstAddress) ?? options[0];
  const effectivePayTokens =
    first && (mode !== Mode.Pair || short)
      ? JSON.stringify([first.address, mode === Mode.Pair ? short?.address : undefined])
      : undefined;
  const previousPayTokens = useRef(effectivePayTokens);
  const payTokensChanged =
    previousPayTokens.current !== undefined &&
    effectivePayTokens !== undefined &&
    previousPayTokens.current !== effectivePayTokens;
  useEffect(() => {
    if (effectivePayTokens === undefined || previousPayTokens.current === effectivePayTokens) return;
    const hadPayTokens = previousPayTokens.current !== undefined;
    previousPayTokens.current = effectivePayTokens;
    if (!hadPayTokens) return;
    setFirstValue("");
    setSecondValue("");
  }, [effectivePayTokens, setFirstValue, setSecondValue]);
  const firstAmount = first ? parseValue(firstValue || "0", first.decimals) : undefined;
  const secondAmount = short ? parseValue(secondValue || "0", short.decimals) : undefined;
  const tokenAmount = lp ? parseValue(lpValue || "0", lp.decimals) : undefined;
  const disabledDeposit =
    operation === Operation.Deposit &&
    Boolean(poolInfo?.isDisabled || (marketAddress && marketsInfo?.[marketAddress]?.isDisabled));
  const input = useMemo((): GmsolLiquidityInput | undefined => {
    if (
      disabledDeposit ||
      payTokensChanged ||
      !market ||
      !lp ||
      !long ||
      !short ||
      !Number.isInteger(slippage) ||
      slippage < 0 ||
      slippage >= 10000
    )
      return undefined;
    const common = {
      marketAddress: market.marketTokenAddress,
      glvAddress: isGlv ? poolAddress : undefined,
      slippageBps: BigInt(slippage),
      receiveNativeSol,
    };
    if (operation === Operation.Shift)
      return !isGlv && !poolInfo?.isDisabled && toMarketAddress && tokenAmount !== undefined && tokenAmount > 0n
        ? { ...common, operation: "shift", tokenAmount, toMarketAddress }
        : undefined;
    if (operation === Operation.Withdrawal)
      return tokenAmount !== undefined && tokenAmount > 0n
        ? { ...common, operation: "withdrawal", tokenAmount }
        : undefined;
    if (
      operation !== Operation.Deposit ||
      !first ||
      firstAmount === undefined ||
      firstAmount < 0n ||
      (mode === Mode.Pair && (secondAmount === undefined || secondAmount < 0n))
    )
      return undefined;
    const { longAmount, shortAmount, marketTokenAmount } = getGmsolDepositAmounts({
      marketMint: market.marketTokenAddress,
      longMint: long.address,
      shortMint: short.address,
      payMint: first.isNative ? WRAPPED_SOL_MINT : first.address,
      isGlv,
      pair: mode === Mode.Pair,
      firstAmount,
      secondAmount: secondAmount ?? 0n,
    });
    if (longAmount + shortAmount + (marketTokenAmount ?? 0n) === 0n) return undefined;
    return {
      ...common,
      operation: "deposit",
      longAmount,
      shortAmount,
      marketTokenAmount,
      payWithNativeSol: first.isNative === true,
    };
  }, [
    disabledDeposit,
    payTokensChanged,
    market,
    lp,
    long,
    short,
    slippage,
    receiveNativeSol,
    isGlv,
    poolAddress,
    operation,
    tokenAmount,
    toMarketAddress,
    poolInfo?.isDisabled,
    first,
    firstAmount,
    mode,
    secondAmount,
  ]);
  const preview = useGmsolLiquidityQuote(input);
  const intent = JSON.stringify([
    wallet.address,
    wallet.walletId,
    networkId,
    poolAddress,
    marketAddress,
    toMarketAddress,
    operation,
    mode,
    first?.address,
    firstValue,
    secondValue,
    lpValue,
    slippage,
    receiveNativeSol,
  ]);
  const fields: PoolLiquidityField[] = [];
  const field = (
    key: string,
    token: TokenData,
    value: string,
    onChange: (value: string) => void,
    choices?: TokenData[]
  ) => ({
    key,
    token,
    value,
    onChange,
    options: choices,
    onTokenChange: setPayTokenAddress,
    onMax:
      token.walletBalance !== undefined && !token.isNative
        ? () => onChange(formatAmountFree(token.walletBalance!, token.decimals))
        : undefined,
  });
  if (operation === Operation.Deposit && first) {
    fields.push(
      field(
        "first",
        first,
        firstValue,
        setFirstValue,
        mode === Mode.Pair
          ? [long, long?.address === WRAPPED_SOL_MINT ? native : undefined].filter((t): t is TokenData => Boolean(t))
          : options
      )
    );
    if (mode === Mode.Pair && short && long?.address !== short.address)
      fields.push(field("second", short, secondValue, setSecondValue));
  } else if (lp) fields.push(field("lp", lp, lpValue, setLpValue));
  const hasAmount = fields.some((entry) => (parseValue(entry.value || "0", entry.token.decimals) ?? 0n) > 0n);
  const hasUnavailableBalance =
    Boolean(wallet.address) && fields.some((entry) => entry.token.walletBalance === undefined);
  const isBalanceSyncing = hasUnavailableBalance && pools.isBalancesLoading && !pools.balancesError;
  const balanceError =
    !wallet.address || !hasAmount
      ? undefined
      : hasUnavailableBalance
        ? t`Wallet balance is unavailable`
        : fields.some(
              (entry) =>
                (parseValue(entry.value || "0", entry.token.decimals) ?? 0n) > (entry.token.walletBalance ?? 0n)
            )
          ? t`Insufficient token balance`
          : undefined;
  const hasCurrentQuote = Boolean(
    isSolanaTradingEnabled &&
      !isPoolAccountsSyncing &&
      hasAmount &&
      preview.quote &&
      !disabledDeposit &&
      !preview.error &&
      !payTokensChanged &&
      !pools.marketError
  );
  const quoteReady = hasCurrentQuote && !balanceError;
  const session = useSyncExternalStore(
    (listener) => solanaActiveSession.subscribe(listener),
    () => solanaActiveSession.getSession()
  );
  const latest = useRef({ intent, wallet, session, ready: quoteReady });
  latest.current = { intent, wallet, session, ready: quoteReady };
  const review = prepared?.intent === intent && prepared.session === session ? prepared.plan : undefined;
  const isUnrelatedFailure =
    !submission &&
    operationState.stage === "failed" &&
    ((operationState.failedIntent !== undefined && operationState.failedIntent !== intent) ||
      (operationState.terminalIdentity !== undefined &&
        (operationState.terminalIdentity.glv ?? operationState.terminalIdentity.market) !== poolAddress));
  const operationStage =
    isUnrelatedTerminal || isUnrelatedFailure || operationState.stage === "dismissed" ? "idle" : operationState.stage;
  const operationError =
    isUnrelatedTerminal || isUnrelatedFailure || (review && !submission && !operationState.busy)
      ? undefined
      : operationState.error;
  const quote = review?.quote ?? preview.quote;
  useEffect(() => {
    setPrepared(undefined);
    setError(undefined);
    setStage("idle");
  }, [intent, session]);
  useEffect(() => {
    if (submission || operationState.stage === "dismissed") {
      setPrepared(undefined);
      setStage("idle");
    }
  }, [submission, operationState.stage]);
  const refetchPools = pools.refetch;
  const refreshBalances = pools.refreshWalletBalances;
  const refresh = useCallback(async () => {
    await Promise.all([refetchPools(), refreshBalances()]);
  }, [refetchPools, refreshBalances]);
  useEffect(() => {
    if (wallet.address) liquidityOperations.restore(wallet.address, refresh);
  }, [wallet.address, refresh]);
  useEffect(() => {
    if (!wallet.address || liquidityOperations.get(wallet.address).completedIntent !== intent) return;
    liquidityOperations.update(wallet.address, { completedIntent: undefined });
    setPrepared(undefined);
    setFirstValue("");
    setSecondValue("");
    setLpValue("");
  }, [operationState.completedIntent, intent, wallet.address, setFirstValue, setSecondValue, setLpValue]);
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    const snapshotIntent = intent;
    try {
      await action();
    } catch (e) {
      if (mounted.current && latest.current.intent === snapshotIntent) {
        setError(getGmsolLiquidityErrorMessage(e));
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const { outputs, fees } = getGmsolLiquidityQuoteAmounts({
    quote,
    lp,
    long,
    short,
    native,
    toToken,
    receiveNativeSol,
  });
  const display = getGmsolLiquidityDisplay({ fields, fees, quote, operation });
  const layoutToken = (address: string | undefined) => {
    if (!address || !pools.syncingPoolAddresses?.has(address)) return;
    const token = pools.progressiveDepositMarketTokensData?.[address];
    if (token) return { address, name: token.name, symbol: token.symbol, decimals: token.decimals };
  };
  const lpLayoutToken = isPoolAccountsSyncing ? layoutToken(poolAddress) : undefined;
  const displayFields =
    !lp && lpLayoutToken && operation !== Operation.Deposit
      ? [...display.fields, { key: "lp", token: lpLayoutToken, value: lpValue }]
      : display.fields;
  const syncingShiftTargets =
    isPoolAccountsSyncing && operation === Operation.Shift && poolAddress
      ? getGmsolShiftTargets(poolAddress).filter((target) => {
          const info = marketsInfo?.[target.marketTokenAddress];
          return info && !info.isDisabled && pools.syncingPoolAddresses?.has(target.marketTokenAddress);
        })
      : [];
  const syncingShiftTarget =
    syncingShiftTargets.find((target) => target.marketTokenAddress === shiftTarget) ?? syncingShiftTargets[0];
  const receiveTokens: (PoolLiquidityFormState["receiveTokens"][number] | undefined)[] =
    operation === Operation.Deposit
      ? [lp ?? lpLayoutToken]
      : operation === Operation.Shift
        ? [toToken ?? layoutToken(syncingShiftTarget?.marketTokenAddress)]
        : [
            ...new Map(
              [long, short]
                .filter((token): token is TokenData => Boolean(token))
                .map((token) => {
                  const received = receiveNativeSol && token.address === WRAPPED_SOL_MINT && native ? native : token;
                  return [received.address, received] as const;
                })
            ).values(),
          ];
  const poolMarkets =
    operation === Operation.Shift
      ? shiftTargets.map((entry) => marketsInfo?.[entry.marketTokenAddress])
      : isGlv
        ? eligible.map((entry) => marketsInfo?.[entry.address])
        : Object.values(marketsInfo ?? {}).filter(
            (entry) => !isGlvInfo(entry) && poolInfo && getMarketIndexName(entry) === getMarketIndexName(poolInfo)
          );
  const networkCostUsd =
    native && review
      ? convertToUsd(
          review.funding.networkFee + review.funding.executionLamports,
          native.decimals,
          getMidPrice(native.prices)
        )
      : undefined;
  const handleReview = () =>
    void run(async () => {
      if (
        !pools.sdk ||
        !preview.quote ||
        !quoteReady ||
        !wallet.address ||
        !session ||
        submission ||
        operationState.busy ||
        balanceError
      )
        return;
      const snapshotIntent = intent;
      const snapshotSession = session;
      setStage("preparing");
      const next = await prepareGmsolLiquidityTransactions({
        sdk: pools.sdk,
        quote: preview.quote,
        owner: wallet.address,
      });
      const currentOperation = liquidityOperations.get(wallet.address);
      if (
        !mounted.current ||
        latest.current.intent !== snapshotIntent ||
        latest.current.session !== snapshotSession ||
        !latest.current.ready ||
        currentOperation.busy ||
        currentOperation.submission ||
        currentOperation.terminalIdentity?.request !== operationState.terminalIdentity?.request
      )
        return;
      setPrepared({ plan: next, intent: snapshotIntent, session: snapshotSession });
      setStage("review");
    });
  const handleCloseReview = () => {
    if (!busy) {
      setPrepared(undefined);
      setStage("idle");
    }
  };
  const handleConfirm = () => {
    if (!review || !latest.current.ready || submission || operationState.busy) return;
    const currentIntent = intent;
    const confirmedSession = session;
    void liquidityOperations.submit(
      review,
      intent,
      () =>
        latest.current.intent === currentIntent && latest.current.session === confirmedSession && latest.current.ready
    );
    setPrepared(undefined);
    setStage("idle");
  };
  const handleAcknowledgePreparation = () => {
    if (!submission || submission.signature) return;
    liquidityOperations.acknowledge(submission.owner, submission.request);
    if (first?.isNative) setPayTokenAddress(WRAPPED_SOL_MINT);
    setFirstValue("");
    setSecondValue("");
    setLpValue("");

    setError(undefined);
    setStage("idle");
  };
  const handleDismissUnknown = () =>
    void run(async () => {
      if (!submission || !session) return;
      if (!(await liquidityOperations.dismissUnknown({ submission, session }))) return;
      if (!mounted.current || latest.current.intent !== intent || latest.current.session !== session) return;
      setPrepared(undefined);
      setFirstValue("");
      setSecondValue("");
      setLpValue("");
      setError(undefined);
      setStage("idle");
    });
  // Balance refresh can run before the submitted amount is cleared in the completion effect.
  const isTrackingRequest = Boolean(submission || operationState.busy || operationState.completedIntent === intent);
  const estimatedNetworkFee = useGmsolLiquidityNetworkFee(
    pools.sdk,
    hasCurrentQuote && !review && !isTrackingRequest ? preview.quote : undefined,
    wallet.address,
    wallet.walletId
  );
  const draftError =
    hasAmount && !isTrackingRequest && !isBalanceSyncing
      ? balanceError ??
        (preview.error || pools.marketError
          ? t`Pool quote is unavailable. Please refresh pool data and try again.`
          : undefined)
      : undefined;
  const displayError =
    (!isSolanaTradingEnabled ? t`Solana trading is unavailable` : undefined) ??
    error ??
    (operation === Operation.Shift && !isPoolAccountsSyncing && (isGlv || !toMarketAddress || poolInfo?.isDisabled)
      ? t`No compatible GM pools are available for this shift.`
      : undefined) ??
    (disabledDeposit ? t`Deposits are disabled for this pool.` : undefined) ??
    operationError ??
    draftError;
  const displayStage =
    stage === "review" && review
      ? "review"
      : submission || operationState.busy || operationStage !== "idle"
        ? operationStage
        : stage === "review"
          ? "idle"
          : stage;
  const unknownSignature = operationStage === "unknown" ? submission?.signature : undefined;
  return children({
    operation,
    mode,
    supportsPair,
    onModeChange: (next) => {
      if (next === Mode.Pair && !supportsPair) return;
      setMode(next);
      setFirstValue("");
      setSecondValue("");
    },
    isGlv,
    fields: displayFields,
    receiveTokens: receiveTokens.filter(
      (token): token is PoolLiquidityFormState["receiveTokens"][number] => token !== undefined
    ),
    isPoolAccountsSyncing,
    poolInfo,
    receivePoolInfo: operation === Operation.Shift && toMarketAddress ? marketsInfo?.[toMarketAddress] : poolInfo,
    poolMarkets: poolMarkets.filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)),
    marketTokensData: operation === Operation.Deposit ? depositTokens : withdrawalTokens,
    logicalFees: display.logicalFees,
    isQuoteLoading: preview.isLoading && !review && !isTrackingRequest,
    isBalanceSyncing: isBalanceSyncing && !isTrackingRequest,
    hasAmount,
    highPriceImpact: !isTrackingRequest && display.highPriceImpact,
    highNetworkFee:
      !isTrackingRequest &&
      networkCostUsd !== undefined &&
      networkCostUsd >= expandDecimals(getExcessiveExecutionFee(networkId), USD_DECIMALS),
    nativeToken: native,
    outputs,
    fees,
    slippageBps: slippage,
    onSlippageChange: setSlippage,
    markets:
      operation === Operation.Shift
        ? shiftTargets.map((entry) => ({
            address: entry.marketTokenAddress,
            label: marketsInfo?.[entry.marketTokenAddress]?.name ?? entry.marketTokenAddress,
          }))
        : eligible.map((entry) => ({
            address: entry.address,
            label: marketsInfo?.[entry.address]?.name ?? entry.address,
          })),
    sourceMarketName: operation === Operation.Shift ? poolInfo?.name : undefined,
    selectedMarket: (operation === Operation.Shift ? toMarketAddress : marketAddress) ?? "",
    onMarketChange: (next) => {
      if (operation === Operation.Shift) setShiftTarget(next);
      else if (isGlv) setMarket(next);
      else setPool(next);
      setFirstValue("");
      setSecondValue("");
      setLpValue("");
    },
    receiveNativeSol:
      operation === Operation.Withdrawal && (long?.address === WRAPPED_SOL_MINT || short?.address === WRAPPED_SOL_MINT)
        ? receiveNativeSol
        : undefined,
    onReceiveNativeSolChange: setReceiveNativeSol,
    connected: Boolean(wallet.address),
    restoring: wallet.isRestoring,
    busy: busy || operationState.busy || sharedBusy,
    error: displayError,
    canReview: Boolean(
      quoteReady &&
        !balanceError &&
        wallet.address &&
        wallet.signTransaction &&
        !isTrackingRequest &&
        !sharedBusy &&
        !busy
    ),
    stage: displayStage,
    recoveryWrappedLamports:
      submission?.wrappedLamports !== undefined && !submission.signature
        ? BigInt(submission.wrappedLamports)
        : undefined,
    funding: review?.funding,
    estimatedNetworkFee,
    onReview: handleReview,
    onCloseReview: handleCloseReview,
    onConfirm: handleConfirm,
    unknownSignature,
    onDismissUnknown: unknownSignature ? handleDismissUnknown : undefined,
    onCheckStatus:
      unknownSignature && wallet.address ? () => void liquidityOperations.check(wallet.address!) : undefined,
    onAcknowledgePreparation: submission && !submission.signature ? handleAcknowledgePreparation : undefined,
  });
}
