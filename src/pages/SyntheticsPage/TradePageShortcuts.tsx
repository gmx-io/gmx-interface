import { useState } from "react";

import { useSharedSorterConfig } from "context/SorterContext/SorterContextProvider";
import { selectPositionsInfoData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectCurrentPositionKey,
  selectPositionsInfoDataSortedByMarket,
} from "context/SyntheticsStateContext/selectors/positionsSelectors";
import { selectShowPnlAfterFees } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useCalcSelector, useSelector } from "context/SyntheticsStateContext/utils";

import { type PositionSortField, sortPositionsByField } from "components/PositionList/sortPositionsByField";
import { TradeShortcutsModal } from "components/TradeShortcuts/TradeShortcutsModal";
import { useTradeShortcuts } from "components/TradeShortcuts/useTradeShortcuts";

export function TradePageShortcuts({ onSelectPosition }: { onSelectPosition: (positionKey: string) => void }) {
  const calcSelector = useCalcSelector();
  const { orderBy, direction } = useSharedSorterConfig<PositionSortField | "unspecified">("position-list");
  const hasPositions = useSelector((s) => Object.keys(selectPositionsInfoData(s) ?? {}).length > 0);
  const [isShortcutListVisible, setIsShortcutListVisible] = useState(false);

  const goToPosition = (step: 1 | -1) => {
    const positions = sortPositionsByField(
      calcSelector(selectPositionsInfoDataSortedByMarket),
      orderBy,
      direction,
      calcSelector(selectShowPnlAfterFees)
    );
    const currentPositionKey = calcSelector(selectCurrentPositionKey);
    const currentIndex = positions.findIndex((position) => position.key === currentPositionKey);
    const startIndex = currentIndex === -1 && step === -1 ? 0 : currentIndex;
    const { key } = positions[(startIndex + step + positions.length) % positions.length];

    onSelectPosition(key);
    document.querySelector(`[data-position-key="${key}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  useTradeShortcuts({
    NextPosition: hasPositions ? () => goToPosition(1) : undefined,
    PreviousPosition: hasPositions ? () => goToPosition(-1) : undefined,
    OpenShortcutList: () => setIsShortcutListVisible(true),
  });

  return <TradeShortcutsModal isVisible={isShortcutListVisible} setIsVisible={setIsShortcutListVisible} />;
}
