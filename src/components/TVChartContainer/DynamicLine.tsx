import { t, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatest, usePrevious } from "react-use";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useTheme } from "context/ThemeContext/ThemeContext";
import { OrderType } from "domain/synthetics/orders";
import { getPositionCloseSizeDeltaUsdForDisplay } from "domain/tpsl/utils";
import { helperToast } from "lib/helperToast";
import { formatUsd, numberToBigint } from "lib/numbers";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { bigMath } from "sdk/utils/bigmath";

import { chartLabelColors, getOrderLineLabel } from "./constants";
import { DynamicChartLine, LineStyle } from "./types";
import type { IChartingLibraryWidget, IOrderLineAdapter } from "../../charting_library";

const LOADER_ANIMATION_STEP_MS = 1000;

export function DynamicLine({
  orderType,
  isLong,
  price,
  id,
  onEdit,
  onCancel,
  tvWidgetRef,
  isMobile,
  isEdited,
  isPending,
  getError,
  marketName,
  sizeData,
  lineLength,
  bodyFontSizePt = 14,
  positionEntryPrice,
  positionSizeInUsd,
  sizeDeltaUsd,
  indexTokenVisualMultiplier,
  isPartial,
  isMarginDeposit,
  isEditable,
  switchToCancelText,
  isCancellable = true,
}: {
  isMobile: boolean;
  // false while the order has a pending change or its cancels are paused
  isCancellable?: boolean;
  isEdited: boolean;
  isPending: boolean;
  tvWidgetRef: React.RefObject<IChartingLibraryWidget>;
  onEdit: (id: string, price?: number) => void;
  onCancel: (id: string) => void;
  getError: (id: string, price: number) => string | undefined;
  lineLength: number;
  bodyFontSizePt?: number;
  switchToCancelText?: string;
} & Omit<DynamicChartLine, "updatedAtTime">) {
  const { _ } = useLingui();
  const { theme } = useTheme();
  const { chartLinesSizeInTokens } = useSettings();
  const lineApi = useRef<IOrderLineAdapter | undefined>(undefined);
  const latestOnEdit = useLatest(onEdit);
  const latestOnCancel = useLatest(onCancel);
  const cancelTooltip = switchToCancelText ?? t`Cancel order`;
  const latestCancelTooltip = useLatest(cancelTooltip);
  const latestPrice = useLatest(price);
  const lineLengthRef = useLatest(lineLength);
  const prevIsPending = usePrevious(isPending);
  const prevIsEdited = usePrevious(isEdited);

  const [error, setError] = useState<string | undefined>(undefined);

  const isGreen = orderType !== OrderType.LimitDecrease && orderType !== OrderType.StopLossDecrease && isLong;

  const palette = isGreen ? chartLabelColors.green : chartLabelColors.red;

  const orderLineColor = palette.text[theme];
  const orderBodyBgBorderColor = palette.bg[theme];
  const orderBodyTextColor = palette.text[theme];

  const buildTitle = useCallback(
    (triggerPriceNumber: number): string => {
      const baseTitle = getOrderLineLabel(_, {
        isLong,
        marketName,
        orderType,
        sizeData,
        showSizeInTokens: chartLinesSizeInTokens,
        isPartial,
        isMarginDeposit,
      });

      if (positionEntryPrice === undefined || positionSizeInUsd === undefined || sizeDeltaUsd === undefined) {
        return baseTitle;
      }

      const triggerPriceBigInt =
        numberToBigint(triggerPriceNumber, USD_DECIMALS) / BigInt(indexTokenVisualMultiplier || 1);

      const priceDiff = isLong ? triggerPriceBigInt - positionEntryPrice : positionEntryPrice - triggerPriceBigInt;
      const closeSizeUsd = getPositionCloseSizeDeltaUsdForDisplay(sizeDeltaUsd, positionSizeInUsd);
      const pnlUsd = bigMath.mulDiv(priceDiff, closeSizeUsd, positionEntryPrice);

      return `${baseTitle} · ${formatUsd(pnlUsd, { displayPlus: true })}`;
    },
    [
      _,
      chartLinesSizeInTokens,
      isLong,
      marketName,
      orderType,
      sizeData,
      isPartial,
      isMarginDeposit,
      positionEntryPrice,
      positionSizeInUsd,
      sizeDeltaUsd,
      indexTokenVisualMultiplier,
    ]
  );

  const title = useMemo(() => buildTitle(price), [buildTitle, price]);
  const latestTitle = useLatest(title);
  const buildTitleRef = useLatest(buildTitle);

  useEffect(() => {
    const chart = tvWidgetRef.current?.activeChart();
    if (!chart) {
      return;
    }

    let cancelled = false;

    const init = () => {
      if (cancelled) {
        return;
      }

      lineApi.current?.remove();

      lineApi.current = chart!
        .createOrderLine({ disableUndo: true })
        .setText(latestTitle.current)
        .setPrice(price)
        .setQuantity(isEditable ? "\u270E" : "")
        .setModifyTooltip(isEditable ? t`Edit order` : "")
        .onModify(() => {
          if (isEditable) {
            latestOnEdit.current(id);
          }
        })
        .setCancelTooltip(latestCancelTooltip.current)
        .setExtendLeft(false)
        .setEditable(isEditable)
        .setLineStyle(LineStyle.Dashed)
        .setLineColor(orderLineColor)

        .setBodyFont(`normal ${bodyFontSizePt}pt "Relative", sans-serif`)
        .setBodyTextColor(orderBodyTextColor)
        .setBodyBackgroundColor(orderBodyBgBorderColor)
        .setBodyBorderColor(orderBodyBgBorderColor)

        .setQuantityBackgroundColor(chartLabelColors.button.bg[theme])
        .setQuantityFont(`normal ${bodyFontSizePt + 4}pt "Relative", sans-serif`)
        .setQuantityBorderColor(orderBodyBgBorderColor)
        .setQuantityTextColor(chartLabelColors.button.icon[theme])

        .setCancelButtonBackgroundColor(chartLabelColors.button.bg[theme])
        .setCancelButtonBorderColor(orderBodyBgBorderColor)
        .setCancelButtonIconColor(chartLabelColors.button.icon[theme]);

      // the chart draws the cancel button only for a line with a cancel callback
      if (isCancellable) {
        lineApi.current.onCancel(() => {
          latestOnCancel.current(id);
        });
      }

      if (!isMobile) {
        lineApi.current
          .setLineLength(lineLengthRef.current, "pixel")
          .onMoving(() => {
            const newPrice = lineApi.current!.getPrice();
            const error = getError(id, newPrice);
            setError(error);

            if (!error) {
              lineApi.current!.setText(buildTitleRef.current(newPrice));
            }
          })
          .onMove(() => {
            const error = getError(id, lineApi.current!.getPrice());

            if (error) {
              helperToast.error(
                <>
                  <span className="text-body-large font-medium">
                    <Trans>Order could not be updated</Trans>
                  </span>
                  <br />
                  <br />
                  {error}
                </>
              );
              lineApi.current!.setPrice(latestPrice.current);
              lineApi.current!.setBodyBackgroundColor(orderBodyBgBorderColor);
              lineApi.current!.setBodyBorderColor(orderBodyBgBorderColor);
              lineApi.current!.setText(latestTitle.current);
              return;
            }

            latestOnEdit.current(id, lineApi.current!.getPrice());
          });
      } else {
        lineApi.current.setLineLength(-1, "pixel");
      }
    };

    chart.dataReady(() => {
      if (cancelled) {
        return;
      }

      const range = chart.getVisibleRange();

      if (range.from === 0 && range.to === 0) {
        chart.onVisibleRangeChanged().subscribe(null, init, true);
      } else {
        init();
      }
    });

    return () => {
      cancelled = true;
      chart.onVisibleRangeChanged().unsubscribe(null, init);

      lineApi.current?.remove();
      lineApi.current = undefined;
    };
  }, [
    _,
    getError,
    id,
    isCancellable,
    isEditable,
    isLong,
    isMobile,
    latestOnCancel,
    latestCancelTooltip,
    latestOnEdit,
    latestPrice,
    lineLengthRef,
    orderType,
    orderLineColor,
    orderBodyBgBorderColor,
    orderBodyTextColor,
    price,
    latestTitle,
    tvWidgetRef,
    bodyFontSizePt,
    theme,
    buildTitleRef,
  ]);

  useEffect(() => {
    lineApi.current?.setCancelTooltip(cancelTooltip);
  }, [cancelTooltip]);

  useEffect(() => {
    if (!lineApi.current || isMobile) {
      return;
    }

    lineApi.current.setLineLength(lineLength, "pixel");
  }, [isMobile, lineLength]);

  useEffect(() => {
    if (!lineApi.current || lineApi.current.getPrice() === price) {
      return;
    }

    lineApi.current.setPrice(price);
  }, [price]);

  useEffect(
    function handleDropEdit() {
      if (!lineApi.current) {
        return;
      }

      if (prevIsEdited && !isEdited && !(isPending || prevIsPending)) {
        lineApi.current.setPrice(price);
        lineApi.current?.setBodyBackgroundColor(orderBodyBgBorderColor);
        lineApi.current?.setBodyBorderColor(orderBodyBgBorderColor);
        lineApi.current?.setText(title);
      }
    },
    [isEdited, isPending, orderBodyBgBorderColor, prevIsEdited, prevIsPending, price, title]
  );

  useEffect(
    function handleDropPending() {
      if (!lineApi.current) {
        return;
      }

      if (prevIsPending && !isPending) {
        let counter = 0;
        const interval = setInterval(() => {
          const text = ".".repeat((counter % 3) + 1);
          lineApi.current?.setQuantity(text);
          counter++;
        }, LOADER_ANIMATION_STEP_MS);

        setTimeout(() => {
          clearInterval(interval);
          lineApi.current?.setQuantity(isEditable ? "\u270E" : "");
          lineApi.current?.setPrice(latestPrice.current);
          lineApi.current?.setBodyBackgroundColor(orderBodyBgBorderColor);
          lineApi.current?.setBodyBorderColor(orderBodyBgBorderColor);
          lineApi.current?.setText(title);
        }, FREQUENT_UPDATE_INTERVAL);
      }
    },
    [isEditable, isPending, latestPrice, orderBodyBgBorderColor, prevIsPending, title]
  );

  useEffect(() => {
    if (error) {
      lineApi.current?.setBodyBackgroundColor(chartLabelColors.error.bg[theme]);
      lineApi.current?.setBodyBorderColor(chartLabelColors.error.bg[theme]);
      lineApi.current?.setText(error);
    } else {
      lineApi.current?.setBodyBackgroundColor(orderBodyBgBorderColor);
      lineApi.current?.setBodyBorderColor(orderBodyBgBorderColor);
      lineApi.current?.setText(title);
    }
  }, [error, orderBodyBgBorderColor, title, theme]);

  return null;
}
