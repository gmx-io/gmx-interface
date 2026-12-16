import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "react-use";

import { isSolanaNetwork, type NetworkId, type SourceChainId } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import type { CloseSizeInputValue } from "domain/synthetics/trade/useCloseSizeInput";
import { getPositionCloseSizeDeltaUsdForDisplay } from "domain/tpsl/utils";
import { BN_ZERO, getBasisPoints, MaxUint256, parseValue } from "lib/numbers";
import { getByKey } from "lib/objects";
import { getAddressKey, isSameAddress } from "sdk/utils/address";
import { bigMath } from "sdk/utils/bigmath";
import {
  isIncreaseOrderType,
  isPositionOrder,
  isStopIncreaseOrderType,
  isStopLossOrderType,
  isSwapOrderType,
  isTriggerDecreaseOrderType,
} from "sdk/utils/orders";
import { applySlippageToPrice } from "sdk/utils/trade";

import { getOrderBatchUpdateInitial } from "./orderBatchUpdateInitial";
import { formatTriggerPriceInputValue, getStoredTriggerPrice, usesStoredTriggerPrice } from "./triggerPriceInput";
import { EditingOrderState, OrderInfo, OrdersInfoData, PositionOrderInfo } from "./types";

export type OrderEditorState = ReturnType<typeof useOrderEditorState>;

type EditorSession = {
  viewedAccount: string | undefined;
  walletAccount: string | undefined;
  networkId: NetworkId;
  srcChainId?: SourceChainId;
};

type OrderEditorDraft = {
  key: string;
  session: EditorSession;
  hasOrder: boolean;
  initialized: boolean;
  initial?: ReturnType<typeof getOrderBatchUpdateInitial>;
  releaseSubmission?: () => void;
};

export function useOrderEditorState(
  ordersInfoData: OrdersInfoData | undefined,
  { viewedAccount, walletAccount, networkId, srcChainId }: EditorSession
) {
  const [cancellingOrdersKeys, setCancellingOrdersKeys] = useState<string[]>([]);
  const [editingOrderState, setEditingOrderState] = useState<EditingOrderState>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sizeInputValue, setSizeInputValue] = useState("");
  const [closeSizeValue, setCloseSizeValue] = useState<CloseSizeInputValue>();
  const [customPriceImpactBps, setCustomPriceImpactBps] = useState<bigint>();
  const [triggerPriceInput, setTriggerPriceInput] = useState<{ value: string; storedPrice?: bigint }>();
  const isTriggerPriceEdited = triggerPriceInput !== undefined && triggerPriceInput.storedPrice === undefined;
  const setTriggerPriceInputValue = useCallback((value: string, storedPrice?: bigint) => {
    setTriggerPriceInput(value ? { value, storedPrice } : undefined);
  }, []);
  const [isReceiveSeparated, setIsReceiveSeparated] = useState<boolean>();

  /* eslint-disable react/hook-use-state */
  const [triggerRatioInputValue, _setTriggerRatioInputValue] = useState<string>("");
  const [selectedAllowedSwapSlippageBps, _setSelectedAllowedSwapSlippageBps] = useState<bigint>();
  /* eslint-enable react/hook-use-state */

  const [defaultAllowedSwapSlippageBps, setDefaultAllowedSwapSlippageBps] = useState<bigint>();
  const [shouldCalculateMinOutputAmount, setShouldCalculateMinOutputAmount] = useState(false);

  const setTriggerRatioInputValue = useCallback(
    (value: string) => {
      _setTriggerRatioInputValue(value);
      setShouldCalculateMinOutputAmount(true);
    },
    [_setTriggerRatioInputValue]
  );

  const setSelectedAllowedSwapSlippageBps = useCallback(
    (value: bigint, shouldCalculateMinOutputAmount = true) => {
      _setSelectedAllowedSwapSlippageBps(value);
      setShouldCalculateMinOutputAmount(shouldCalculateMinOutputAmount);
    },
    [_setSelectedAllowedSwapSlippageBps]
  );

  const orders = useLatest(ordersInfoData);
  const viewedAccountKey = viewedAccount && getAddressKey(viewedAccount);
  const walletAccountKey = walletAccount && getAddressKey(walletAccount);
  const session = useMemo(
    () => ({ viewedAccount: viewedAccountKey, walletAccount: walletAccountKey, networkId, srcChainId }),
    [viewedAccountKey, walletAccountKey, networkId, srcChainId]
  );
  const liveSession = useRef<EditorSession | undefined>(session);
  useLayoutEffect(() => {
    liveSession.current = session;
    return () => {
      liveSession.current = undefined;
    };
  }, [session]);

  const currentDraft = useRef<OrderEditorDraft>();
  const updateEditingOrderState = useCallback(
    (nextState: EditingOrderState | undefined) => {
      if (liveSession.current !== session) return;
      const key = nextState?.orderKey;
      const order = getByKey(orders.current, key);
      const previous = currentDraft.current;
      if (!key || previous?.key !== key || previous.session !== session) {
        currentDraft.current = key ? { key, session, hasOrder: false, initialized: false } : undefined;
        setCloseSizeValue(undefined);
        setCustomPriceImpactBps(undefined);
        setIsSubmitting(false);
        setSizeInputValue("");
        setTriggerPriceInputValue("");
        _setTriggerRatioInputValue("");
        setIsReceiveSeparated(undefined);
        setShouldCalculateMinOutputAmount(false);
      }

      // Chart opens may precede the first account-scoped row. Capture it once, never on a refetch.
      const next = currentDraft.current;
      if (next && !next.hasOrder && order && isSameAddress(order.account, session.viewedAccount)) {
        next.hasOrder = true;
        if (isPositionOrder(order) && order.marketInfo.tradeMath === "gmsol") {
          next.initial = getOrderBatchUpdateInitial(order);
        }
      }

      setEditingOrderState(nextState);
    },
    [orders, session, setTriggerPriceInputValue]
  );

  const order = getByKey(ordersInfoData, editingOrderState?.orderKey);
  const positionOrder = order && isPositionOrder(order) ? order : undefined;
  const storedAcceptablePrice = positionOrder?.acceptablePrice;
  useLayoutEffect(() => {
    setCustomPriceImpactBps(undefined);
  }, [storedAcceptablePrice]);
  const draft = currentDraft.current;
  const openedTriggerPrice = draft?.initial?.triggerPrice;
  const storedTriggerPrice = openedTriggerPrice ?? positionOrder?.triggerPrice;
  const visualMultiplier = positionOrder?.indexToken?.visualMultiplier;
  const triggerPriceInputValue = useMemo(() => {
    if (
      triggerPriceInput?.storedPrice !== undefined &&
      storedTriggerPrice !== undefined &&
      triggerPriceInput.storedPrice !== storedTriggerPrice
    ) {
      return formatTriggerPriceInputValue(storedTriggerPrice, visualMultiplier);
    }
    return triggerPriceInput?.value ?? "";
  }, [storedTriggerPrice, triggerPriceInput, visualMultiplier]);
  useLayoutEffect(() => {
    if (!draft || !editingOrderState) return;
    const owned = order && isSameAddress(order.account, session.viewedAccount);
    if (draft.session !== session || (order && !owned)) {
      // Changing wallet/network retires the old draft even when the new account has no such order.
      updateEditingOrderState(owned ? { ...editingOrderState } : undefined);
    } else if (owned && !draft.hasOrder) {
      updateEditingOrderState({ ...editingOrderState });
    }
  }, [draft, editingOrderState, order, session, updateEditingOrderState]);

  const isCurrentDraft = useCallback(
    () => draft !== undefined && currentDraft.current === draft && liveSession.current === draft.session,
    [draft]
  );
  const beginInitialization = useCallback(
    (positionSizeUsd: bigint | undefined) => {
      if (!draft?.hasOrder || !isCurrentDraft() || draft.initialized) return false;
      draft.initialized = true;
      if (isSolanaNetwork(networkId) && positionOrder && isTriggerDecreaseOrderType(positionOrder.orderType)) {
        const size = positionOrder.sizeDeltaUsd;
        if (size === MaxUint256) {
          setCloseSizeValue({ kind: "percentage", percent: 100 });
        } else {
          const usd = getPositionCloseSizeDeltaUsdForDisplay(size, positionSizeUsd);
          setCloseSizeValue({
            kind: "usd",
            usd: positionSizeUsd === undefined ? usd : bigMath.min(usd, positionSizeUsd),
          });
        }
      }
      return true;
    },
    [draft, isCurrentDraft, networkId, positionOrder]
  );
  const changeCloseSize = useCallback(
    (value: CloseSizeInputValue) => {
      if (isCurrentDraft()) setCloseSizeValue(value);
    },
    [isCurrentDraft]
  );
  const closeSizeInputState = useMemo(
    () => ({ value: closeSizeValue, onChange: changeCloseSize }),
    [closeSizeValue, changeCloseSize]
  );

  const acquireSubmission = useCallback(() => {
    if (!draft?.hasOrder || !isCurrentDraft() || draft.releaseSubmission) return undefined;
    if (!draft.session.walletAccount || draft.session.walletAccount !== draft.session.viewedAccount) return undefined;
    const release = () => {
      if (draft.releaseSubmission !== release) return;
      draft.releaseSubmission = undefined;
      if (isCurrentDraft()) setIsSubmitting(false);
    };
    draft.releaseSubmission = release;
    setIsSubmitting(true);
    return release;
  }, [draft, isCurrentDraft]);

  const triggerPrice = useMemo(() => {
    const storedPrice = getStoredTriggerPrice(order, triggerPriceInputValue, isTriggerPriceEdited, openedTriggerPrice);
    if (storedPrice !== undefined) {
      return storedPrice;
    }

    let triggerPrice = parseValue(triggerPriceInputValue || "0", USD_DECIMALS);

    if (triggerPrice === 0n) {
      triggerPrice = undefined;
    }

    if (order && !isSwapOrderType(order.orderType)) {
      const positionOrder = order as PositionOrderInfo;
      const toToken = positionOrder?.indexToken;

      if (triggerPrice !== undefined && toToken?.visualMultiplier) {
        triggerPrice = triggerPrice / BigInt(toToken?.visualMultiplier ?? 1);
      }
    }

    return triggerPrice;
  }, [isTriggerPriceEdited, openedTriggerPrice, order, triggerPriceInputValue]);

  const setAcceptablePriceImpactBps = useCallback(
    (bps: bigint) => {
      if (isCurrentDraft()) setCustomPriceImpactBps(bps);
    },
    [isCurrentDraft]
  );
  const { acceptablePrice, acceptablePriceImpactBps, initialAcceptablePriceImpactBps } = useAcceptablePrice(
    order,
    triggerPrice,
    customPriceImpactBps
  );

  return useMemo(() => {
    return {
      cancellingOrdersKeys,
      setCancellingOrdersKeys,
      editingOrderState,
      setEditingOrderState: updateEditingOrderState,
      isSubmitting,
      acquireSubmission,
      isCurrentDraft,
      beginInitialization,
      closeSizeInputState,
      openedInitial: draft?.initial,
      sizeInputValue,
      setSizeInputValue,
      triggerPriceInputValue,
      isTriggerPriceEdited,
      setTriggerPriceInputValue,
      triggerRatioInputValue,
      setTriggerRatioInputValue,
      isReceiveSeparated,
      setIsReceiveSeparated,

      defaultAllowedSwapSlippageBps,
      setDefaultAllowedSwapSlippageBps,
      selectedAllowedSwapSlippageBps,
      setSelectedAllowedSwapSlippageBps,

      acceptablePrice,
      acceptablePriceImpactBps,
      initialAcceptablePriceImpactBps,
      setAcceptablePriceImpactBps,

      shouldCalculateMinOutputAmount,
      setShouldCalculateMinOutputAmount,
    };
  }, [
    acceptablePrice,
    acquireSubmission,
    isCurrentDraft,
    beginInitialization,
    closeSizeInputState,
    draft,
    acceptablePriceImpactBps,
    cancellingOrdersKeys,
    editingOrderState,
    updateEditingOrderState,
    initialAcceptablePriceImpactBps,
    isSubmitting,
    setAcceptablePriceImpactBps,
    sizeInputValue,
    triggerPriceInputValue,
    isTriggerPriceEdited,
    setTriggerPriceInputValue,
    triggerRatioInputValue,
    isReceiveSeparated,

    defaultAllowedSwapSlippageBps,
    setDefaultAllowedSwapSlippageBps,
    selectedAllowedSwapSlippageBps,
    setSelectedAllowedSwapSlippageBps,

    shouldCalculateMinOutputAmount,
    setShouldCalculateMinOutputAmount,

    setTriggerRatioInputValue,
  ]);
}

function useAcceptablePrice(
  order: OrderInfo | undefined,
  triggerPrice: bigint | undefined,
  customPriceImpactBps: bigint | undefined
): {
  acceptablePrice: bigint;
  initialAcceptablePriceImpactBps: bigint;
  acceptablePriceImpactBps: bigint;
} {
  const { isSetAcceptablePriceImpactEnabled } = useSettings();
  const isSwapOrder = order ? isSwapOrderType(order.orderType) : false;

  let initialAcceptablePriceImpactBps = BN_ZERO;
  if (order && !isSwapOrder) {
    const positionOrder = order as PositionOrderInfo;
    const initialAcceptablePrice = positionOrder.acceptablePrice;
    const initialTriggerPrice = positionOrder.triggerPrice;
    const initialPriceDelta =
      initialAcceptablePrice === undefined ? 0n : bigMath.abs(initialAcceptablePrice - (initialTriggerPrice ?? 0n));
    initialAcceptablePriceImpactBps =
      initialTriggerPrice === 0n ? 0n : getBasisPoints(initialPriceDelta, initialTriggerPrice);
  }

  const acceptablePriceImpactBps = customPriceImpactBps ?? initialAcceptablePriceImpactBps;

  let acceptablePrice = BN_ZERO;
  if (order) {
    if (isSwapOrder) {
      acceptablePrice = BN_ZERO;
    } else if (
      usesStoredTriggerPrice(order) &&
      triggerPrice === order.triggerPrice &&
      acceptablePriceImpactBps === initialAcceptablePriceImpactBps
    ) {
      // Size and receive-mode edits retain the stored bound, even if local protection settings differ.
      acceptablePrice = (order as PositionOrderInfo).acceptablePrice;
    } else if (isStopLossOrderType(order.orderType) || isStopIncreaseOrderType(order.orderType)) {
      // For Stop Loss and Stop Market orders Acceptable Price is not applicable and set to 0 or MaxUnit256
      acceptablePrice = (order as PositionOrderInfo).acceptablePrice;
    } else if (!isSetAcceptablePriceImpactEnabled) {
      const increaseOrderAcceptablePrice = order.isLong ? MaxUint256 : 0n;
      const decreaseOrderAcceptablePrice = order.isLong ? 0n : MaxUint256;
      acceptablePrice = isIncreaseOrderType(order.orderType)
        ? increaseOrderAcceptablePrice
        : decreaseOrderAcceptablePrice;
    } else {
      const initialTriggerPrice = (order as PositionOrderInfo).triggerPrice;
      acceptablePrice = applySlippageToPrice(
        Number(acceptablePriceImpactBps),
        triggerPrice ?? initialTriggerPrice,
        order.isLong,
        isIncreaseOrderType(order.orderType)
      );
    }
  }

  return {
    acceptablePrice,
    acceptablePriceImpactBps,
    initialAcceptablePriceImpactBps,
  };
}
