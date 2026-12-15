import cx from "classnames";
import type { ReactNode } from "react";

import { type OrderChangeUiState, useFinishOrderChange } from "context/SyntheticsStateContext/hooks/orderChangesHooks";
import { getPendingOrdersExcludedMessage } from "domain/synthetics/orderChanges/orderChangeTexts";

import Button from "components/Button/Button";
import StandardTooltip from "components/Tooltip/StandardTooltip";

/** "Cancel pending · 4m 12s" with the effective time in its tooltip */
export function OrderChangeBadge({ state, className }: { state: OrderChangeUiState; className?: string }) {
  if (!state.label) {
    return null;
  }

  return (
    <StandardTooltip
      className={cx("shrink-0", className)}
      handleClassName="whitespace-nowrap rounded-full bg-yellow-300/20 px-6 py-[1.5px] text-12 font-medium leading-[1.25] text-yellow-text"
      variant="none"
      shouldStopPropagation="touch"
      shouldPreventDefault={false}
      content={state.description}
    >
      {state.label}
    </StandardTooltip>
  );
}

/** A disabled button gives no hover on a phone, so mobile cards show the tooltip text as a line */
export function OrderChangeDescription({ state, className }: { state: OrderChangeUiState; className?: string }) {
  if (!state.description) {
    return null;
  }

  return <div className={cx("text-12 text-typography-secondary", className)}>{state.description}</div>;
}

export function FinishOrderChangeButton({
  state,
  variant,
  withTooltip,
}: {
  state: OrderChangeUiState;
  variant: "ghost" | "secondary";
  withTooltip: boolean;
}) {
  const { onFinish, isFinishing } = useFinishOrderChange(state.pendingChange);

  if (!state.finishLabel) {
    return null;
  }

  const button = (
    <Button variant={variant} onClick={onFinish} disabled={isFinishing}>
      {state.finishLabel}
    </Button>
  );

  return withTooltip ? <StandardTooltip handle={button} variant="none" content={state.description} /> : button;
}

/** A disabled action explains itself in a tooltip */
export function DisabledReasonTooltip({ reason, children }: { reason: string | undefined; children: ReactNode }) {
  if (!reason) {
    return <>{children}</>;
  }

  return <StandardTooltip handle={children} variant="none" isHandlerDisabled content={reason} />;
}

export function BulkCancelExcludedTooltip({ excludedCount, children }: { excludedCount: number; children: ReactNode }) {
  if (excludedCount <= 0) {
    return <>{children}</>;
  }

  return <StandardTooltip handle={children} variant="none" content={getPendingOrdersExcludedMessage(excludedCount)} />;
}
