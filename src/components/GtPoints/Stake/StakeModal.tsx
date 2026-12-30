import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useEffect, useMemo, useState } from "react";

import { formatAmountFree, parseValue } from "lib/numbers";

import Button from "components/Button/Button";
import Checkbox from "components/Checkbox/Checkbox";
import Modal from "components/Modal/Modal";
import NumberInput from "components/NumberInput/NumberInput";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";

import LockIcon from "img/ic_lock.svg?react";

import { formatMinStakeAmount, formatTableDateTime, getMinStakeAmount } from "../gtPointsFormat";
import { LP_TOKEN_DECIMALS, MIN_STAKE_USD, type GtStakeToken, type GtWalletLpToken } from "../gtPointsTypes";
import { formatLpAmount, formatUsdValue, StakeTokenLabel } from "./StakeTokenLabel";

type PickedToken = {
  item: GtWalletLpToken;
  amount: bigint;
  /** Undefined without a price: such tokens can't be picked */
  minAmount: bigint | undefined;
  isBelowMin: boolean;
};

/** "GLV (Forex)", "GM (NATGAS/USD)": names the token in button messages, like GMX's "Max ETH amount exceeded" */
const tokenTag = (token: GtStakeToken) => `${token.kind} (${token.name})`;

// Every amount problem shows on the disabled button, in GMX's button wording, naming the token.
function getStakeError(picked: PickedToken[]) {
  if (picked.length === 0) return t`Select a token`;
  if (picked.some(({ amount }) => amount === 0n)) return t`Enter an amount`;

  const overMax = picked.find(({ item, amount }) => amount > item.balance);
  if (overMax) return t`Max ${tokenTag(overMax.item.token)} amount exceeded`;

  // A price can disappear after a token was picked
  const noPrice = picked.find(({ minAmount }) => minAmount === undefined);
  if (noPrice) return t`No price for ${tokenTag(noPrice.item.token)} right now`;

  const belowMin = picked.find(({ isBelowMin }) => isBelowMin);
  if (!belowMin || belowMin.minAmount === undefined) return undefined;
  const tokenDecimals = belowMin.item.token.decimals ?? LP_TOKEN_DECIMALS;
  return t`Min stake: ${formatMinStakeAmount(belowMin.minAmount, belowMin.item.token.kind, tokenDecimals)} (${belowMin.item.token.name})`;
}

type Props = {
  isVisible: boolean;
  setIsVisible: (isVisible: boolean) => void;
  wallet: GtWalletLpToken[];
  minStakeUsd?: bigint;
};

export function StakeModal({ isVisible, setIsVisible, wallet, minStakeUsd = MIN_STAKE_USD }: Props) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const now = Math.floor(Date.now() / 1000);

  useEffect(() => {
    if (!isVisible) setInputs({});
  }, [isVisible]);

  const isClosed = (item: GtWalletLpToken) =>
    Boolean(item.token.isMarketClosed) || (item.token.closedUntil !== undefined && item.token.closedUntil > now);

  const tokens = useMemo(() => wallet.filter((item) => item.balance > 0n), [wallet]);

  const picked = useMemo<PickedToken[]>(
    () =>
      tokens
        .filter((item) => inputs[item.token.id] !== undefined)
        .map((item) => {
          const tokenDecimals = item.token.decimals ?? LP_TOKEN_DECIMALS;
          const amount = parseValue(inputs[item.token.id] || "0", tokenDecimals) ?? 0n;
          // Each picked token is checked on its own against minStakeUsd worth at its current price.
          // Without a price the minimum can't be checked, so such tokens can't be picked (see below).
          const minAmount = getMinStakeAmount(item, minStakeUsd);
          return {
            item,
            amount,
            minAmount,
            isBelowMin: amount > 0n && minAmount !== undefined && amount < minAmount,
          };
        }),
    [tokens, inputs, minStakeUsd]
  );

  const totalValueUsd = picked.reduce(
    (sum, { item, amount }) =>
      item.balance > 0n && item.valueUsd !== undefined ? sum + (item.valueUsd * amount) / item.balance : sum,
    0n
  );

  const error = getStakeError(picked);
  // TRD-343 (blocked by gmx-api TRD-311): Stake session prepare/complete endpoints are not yet deployed.
  const buttonLabel = error ?? t`Staking is not available yet`;

  return (
    <Modal isVisible={isVisible} setIsVisible={setIsVisible} label={<Trans>Stake GLV / GM</Trans>}>
      {tokens.length === 0 ? (
        // Nothing to stake yet: explain, and point to Pools, where GLV and GM are bought.
        <div className="flex w-[480px] max-w-full flex-col gap-16">
          <span className="text-body-medium text-typography-secondary">
            <Trans>You have no GLV or GM to stake. Buy some on the Pools page first.</Trans>
          </span>
          <Button variant="primary-action" className="w-full" to="/pools">
            <Trans>Buy GLV / GM</Trans>
          </Button>
        </div>
      ) : (
        <div className="flex w-[480px] max-w-full flex-col gap-16">
          <span className="text-body-small text-typography-secondary">
            <Trans>Pick the tokens to stake and enter the amounts. Each one becomes its own stake position.</Trans>
          </span>

          <div className="flex flex-col gap-8 max-h-[340px] overflow-y-auto">
            {tokens.map((item) => {
              const closed = isClosed(item);
              const noPrice = getMinStakeAmount(item, minStakeUsd) === undefined;
              const blocked = closed || noPrice;
              const isPicked = inputs[item.token.id] !== undefined;
              const tokenDecimals = item.token.decimals ?? LP_TOKEN_DECIMALS;

              return (
                <div
                  key={item.token.id}
                  className={cx("flex flex-col gap-12 rounded-8 border-1/2 p-12", {
                    "border-blue-300 bg-slate-800": isPicked,
                    "border-slate-600": !isPicked,
                  })}
                >
                  <div className="flex items-center gap-10">
                    <Checkbox
                      className="grow text-left"
                      isChecked={isPicked}
                      disabled={blocked && !isPicked}
                      setIsChecked={(isChecked) =>
                        setInputs(({ [item.token.id]: _removed, ...rest }) =>
                          isChecked ? { ...rest, [item.token.id]: "" } : rest
                        )
                      }
                    >
                      <span className={cx({ "opacity-50": blocked })}>
                        <StakeTokenLabel token={item.token} size={28} />
                      </span>
                    </Checkbox>
                    <span className={cx("flex flex-col items-end", { "opacity-50": blocked })}>
                      <span className="text-body-medium numbers">{formatLpAmount(item.balance, item.token)}</span>
                      <span className="text-body-small text-typography-secondary numbers">
                        {item.valueUsd === undefined ? "–" : formatUsdValue(item.valueUsd)}
                      </span>
                    </span>
                  </div>

                  {closed ? (
                    <div className="text-body-small flex items-start gap-6 text-yellow-300">
                      <LockIcon className="mt-1 size-14 shrink-0" />
                      {item.token.closedUntil !== undefined ? (
                        <Trans>
                          Market closed. This market has trading hours, so its {item.token.kind} can be staked only while
                          it's open. Opens {formatTableDateTime(item.token.closedUntil)}.
                        </Trans>
                      ) : (
                        <Trans>
                          Market closed. This market has trading hours, so its {item.token.kind} can be staked only while
                          it's open.
                        </Trans>
                      )}
                    </div>
                  ) : noPrice ? (
                    <div className="text-body-small flex items-start gap-6 text-yellow-300">
                      <LockIcon className="mt-1 size-14 shrink-0" />
                      <Trans>No price for this token right now, so it can't be staked</Trans>
                    </div>
                  ) : null}

                  {isPicked ? (
                    <div className="flex items-center gap-8 rounded-8 bg-slate-900 px-12 py-8">
                      <NumberInput
                        value={inputs[item.token.id]}
                        onValueChange={(event) =>
                          setInputs((current) => ({ ...current, [item.token.id]: event.target.value }))
                        }
                        className="bg-transparent text-body-large min-w-0 grow font-medium outline-none numbers"
                        placeholder="0.0"
                      />
                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() =>
                          setInputs((current) => ({
                            ...current,
                            [item.token.id]: formatAmountFree(item.balance, tokenDecimals),
                          }))
                        }
                      >
                        <Trans>Max</Trans>
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-10">
            <SyntheticsInfoRow label={<Trans>Tokens to stake</Trans>} value={picked.length} />
            <SyntheticsInfoRow
              label={<Trans>Total value</Trans>}
              value={<span className="numbers">{formatUsdValue(totalValueUsd)}</span>}
            />
            <SyntheticsInfoRow label={<Trans>Starting APR</Trans>} value={<Trans>0%, rising from week 1</Trans>} />
          </div>

          <Button variant="primary-action" className="w-full" disabled>
            {buttonLabel}
          </Button>
        </div>
      )}
    </Modal>
  );
}
