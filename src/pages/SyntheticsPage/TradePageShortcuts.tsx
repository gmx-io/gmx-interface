import { flushSync } from "react-dom";

import { useSharedSorterConfig } from "context/SorterContext/SorterContextProvider";
import { selectPositionsInfoData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectCurrentPositionKey,
  selectPositionsInfoDataSortedByMarket,
} from "context/SyntheticsStateContext/selectors/positionsSelectors";
import { selectShowPnlAfterFees } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useCalcSelector, useSelector } from "context/SyntheticsStateContext/utils";

import { type PositionSortField, sortPositionsByField } from "components/PositionList/sortPositionsByField";
import {
  setShortcutListVisible,
  useProvideShortcutList,
  useShortcutList,
} from "components/TradeShortcuts/shortcutListStore";
import { TradeShortcutsModal } from "components/TradeShortcuts/TradeShortcutsModal";
import { useTradeShortcuts } from "components/TradeShortcuts/useTradeShortcuts";

export function TradePageShortcuts({ onSelectPosition }: { onSelectPosition: (positionKey: string) => void }) {
  const calcSelector = useCalcSelector();
  const { orderBy, direction } = useSharedSorterConfig<PositionSortField | "unspecified">("position-list");
  const hasPositions = useSelector((s) => Object.keys(selectPositionsInfoData(s) ?? {}).length > 0);
  const { isVisible: isShortcutListVisible } = useShortcutList();
  useProvideShortcutList();

  const goToPosition = (step: 1 | -1) => {
    const positions = sortPositionsByField(
      calcSelector(selectPositionsInfoDataSortedByMarket),
      orderBy,
      direction,
      calcSelector(selectShowPnlAfterFees)
    );
    const orderedPositions = step === 1 ? positions : [...positions].reverse();
    const currentPositionKey = calcSelector(selectCurrentPositionKey);
    const nextIndex = orderedPositions.findIndex((position) => position.key === currentPositionKey) + 1;

    for (const { key } of [...orderedPositions.slice(nextIndex), ...orderedPositions.slice(0, nextIndex)]) {
      flushSync(() => onSelectPosition(key));

      if (calcSelector(selectCurrentPositionKey) === key) {
        document
          .querySelector(`[data-position-key="${key}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }
    }
  };

  useTradeShortcuts({
    NextPosition: hasPositions ? () => goToPosition(1) : undefined,
    PreviousPosition: hasPositions ? () => goToPosition(-1) : undefined,
    OpenShortcutList: () => setShortcutListVisible(true),
  });

  return <TradeShortcutsModal isVisible={isShortcutListVisible} setIsVisible={setShortcutListVisible} />;
}
