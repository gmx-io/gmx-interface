import { Trans, t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  DEFAULT_ONE_CLICK_SESSION_DURATION,
  DEFAULT_ONE_CLICK_SESSION_MAX_ACTIONS,
  MAX_ONE_CLICK_SESSION_ACTIONS,
  MAX_ONE_CLICK_SESSION_DAYS,
} from "config/oneClickTrading";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import { useBigNumberInput } from "domain/synthetics/common/useBigNumberInput";
import { getRemainingSubaccountActions, getRemainingSubaccountSeconds } from "domain/synthetics/subaccount";
import { getCanReuseSubaccount, type SubaccountLimits } from "domain/synthetics/subaccount/utils";
import { bigMath } from "sdk/utils/bigmath";
import { periodToSeconds } from "sdk/utils/time";

import Button from "components/Button/Button";
import { ExpandableRow } from "components/ExpandableRow";
import SuggestionInput from "components/SuggestionInput/SuggestionInput";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";

const SECONDS_IN_DAY = BigInt(periodToSeconds(1, "1d"));

const DEFAULT_LIMITS: SubaccountLimits = {
  remainingActions: BigInt(DEFAULT_ONE_CLICK_SESSION_MAX_ACTIONS),
  remainingSeconds: BigInt(DEFAULT_ONE_CLICK_SESSION_DURATION),
};

// Whole numbers are kept as digit strings: parseInt turns long inputs into "1e+21", which BigInt cannot parse.
function toWholeNumberString(value: string) {
  const [integerPart] = value.split(".");
  return integerPart.replace(/\D/g, "").replace(/^0+(?=\d)/, "") || "0";
}

const MAX_ACTIONS = BigInt(MAX_ONE_CLICK_SESSION_ACTIONS);
const MAX_SECONDS = BigInt(MAX_ONE_CLICK_SESSION_DAYS) * SECONDS_IN_DAY;

// secondsToPeriod goes through Number, which turns a very long saved limit into Infinity
function secondsToDays(seconds: bigint) {
  return seconds > 0n ? (seconds + SECONDS_IN_DAY - 1n) / SECONDS_IN_DAY : 0n;
}

export function OneClickAdvancedSettings() {
  const {
    subaccount,
    subaccountConfig,
    updateSubaccountSettings,
    initialSettings,
    setInitialSettings,
    isLegacySubaccountActive,
    isLegacySubaccountStatusLoading,
  } = useSubaccountContext();
  const { expressOrdersEnabled } = useSettings();
  const [isExpanded, setIsExpanded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const { displayValue: remainingActionsString, setDisplayValue: setRemainingActionsString } = useBigNumberInput(
    0n,
    0,
    0
  );

  const { displayValue: daysLimitString, setDisplayValue: setDaysLimitString } = useBigNumberInput(0n, 0, 0);

  const onChangeRemainingActions = useCallback(
    (value: string) => setRemainingActionsString(toWholeNumberString(value)),
    [setRemainingActionsString]
  );

  const onChangeDaysLimit = useCallback(
    (value: string) => setDaysLimitString(toWholeNumberString(value)),
    [setDaysLimitString]
  );

  const currentLimits: SubaccountLimits = useMemo(
    () =>
      subaccount
        ? {
            remainingActions: bigMath.max(0n, getRemainingSubaccountActions(subaccount)),
            remainingSeconds: getRemainingSubaccountSeconds(subaccount),
          }
        : initialSettings ?? DEFAULT_LIMITS,
    [subaccount, initialSettings]
  );

  const nextLimits: SubaccountLimits = useMemo(
    () => ({
      remainingActions: BigInt(remainingActionsString),
      remainingSeconds: BigInt(daysLimitString) * SECONDS_IN_DAY,
    }),
    [remainingActionsString, daysLimitString]
  );

  const disabled = useMemo(() => {
    const { remainingActions, remainingSeconds } = nextLimits;
    // the inputs show whole days, so an active session's exact remaining seconds are compared as days
    const notChanged =
      currentLimits.remainingActions === remainingActions &&
      secondsToDays(currentLimits.remainingSeconds) === secondsToDays(remainingSeconds);
    const isTooLarge = remainingActions > MAX_ACTIONS || remainingSeconds > MAX_SECONDS;
    const isInvalid =
      (remainingActions === 0n || remainingSeconds === 0n) && !getCanReuseSubaccount(subaccount, subaccountConfig);

    // in Express a legacy key's status decides whether Save replaces the key or keeps the limits for later
    return notChanged || isTooLarge || isInvalid || (expressOrdersEnabled && isLegacySubaccountStatusLoading);
  }, [subaccount, subaccountConfig, currentLimits, nextLimits, expressOrdersEnabled, isLegacySubaccountStatusLoading]);

  const handleSave = useCallback(() => {
    // in Express an active legacy key is replaced right away: limits kept only in memory are lost on reload.
    // In Classic a new key would turn One-Click on, so the limits are only kept
    const shouldReplaceLegacyKey = expressOrdersEnabled && isLegacySubaccountActive;

    if (!subaccount && !shouldReplaceLegacyKey) {
      setInitialSettings(nextLimits);
      return;
    }

    setIsSaving(true);
    updateSubaccountSettings({
      nextRemainigActions: nextLimits.remainingActions,
      nextRemainingSeconds: nextLimits.remainingSeconds,
    }).finally(() => setIsSaving(false));
  }, [
    subaccount,
    expressOrdersEnabled,
    isLegacySubaccountActive,
    nextLimits,
    updateSubaccountSettings,
    setInitialSettings,
  ]);

  useEffect(
    function initSettings() {
      setRemainingActionsString(currentLimits.remainingActions.toString());
      setDaysLimitString(secondsToDays(currentLimits.remainingSeconds).toString());
    },
    [setRemainingActionsString, setDaysLimitString, currentLimits]
  );

  return (
    <div>
      <ExpandableRow
        open={isExpanded}
        onToggle={setIsExpanded}
        title={<Trans>One-Click settings</Trans>}
        className="mb-4"
      >
        <div className="flex flex-col gap-14">
          <SyntheticsInfoRow
            label={
              <StandardTooltip variant="iconStroke" content={t`Maximum actions before reauthorization required`}>
                <Trans>Allowed actions</Trans>
              </StandardTooltip>
            }
          >
            <SuggestionInput
              value={remainingActionsString}
              setValue={onChangeRemainingActions}
              label={t`Action(s)`}
              placeholder="0"
              className="w-[112px]"
              stripLeadingZeros
            />
          </SyntheticsInfoRow>

          <SyntheticsInfoRow
            label={
              <StandardTooltip variant="iconStroke" content={t`Maximum days before reauthorization required`}>
                <Trans>Time limit</Trans>
              </StandardTooltip>
            }
          >
            <SuggestionInput
              value={daysLimitString}
              setValue={onChangeDaysLimit}
              label={t`Day(s)`}
              placeholder="0"
              className="w-[112px]"
              stripLeadingZeros
            />
          </SyntheticsInfoRow>

          <Button
            onClick={handleSave}
            variant="primary-action"
            className="mt-6 h-36 w-full bg-blue-600 py-3 text-typography-primary"
            disabled={disabled || isSaving}
          >
            <Trans>Save settings</Trans>
          </Button>
        </div>
      </ExpandableRow>
    </div>
  );
}
