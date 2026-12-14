import { t } from "@lingui/macro";
import cx from "classnames";
import { CSSProperties, ReactNode, useCallback } from "react";

import Button from "components/Button/Button";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";

type Section = {
  showUsdWithoutSign?: boolean;
  buttonText?: ReactNode;
  tooltipText: ReactNode;
  onButtonClick?: () => void;
  usd: bigint | undefined;
};

type Props = {
  title: string;
  style?: CSSProperties;
  sections: Readonly<[Section, Section?]>;
};

export function ClaimableCardUI({ title, style, sections }: Props) {
  const [section1, section2] = sections;

  return (
    <div
      className="flex w-full flex-col justify-between gap-12 border-b-1/2 border-slate-600 bg-slate-900 px-20 py-12"
      style={style}
    >
      <div className="text-[11px] font-medium uppercase text-typography-secondary">{title}</div>
      <div className={cx("grid", section2 && "grid-cols-2")}>
        <Section title={t`Positive funding fees`} {...section1} />
        {section2 && <Section title={t`Price impact rebates`} {...section2} />}
      </div>
    </div>
  );
}

function Section({
  buttonText,
  onButtonClick,
  showUsdWithoutSign,
  tooltipText,
  title,
  usd,
}: Section & { title: string }) {
  const renderTooltipContent = useCallback(() => tooltipText, [tooltipText]);

  const amount = showUsdWithoutSign ? (
    <UsdValue usd={usd} className="numbers" />
  ) : (
    <DeltaUsdValue deltaUsd={usd} className="numbers" />
  );

  return (
    <div
      className={`flex grow items-end justify-between gap-8 border-r-1/2 border-r-slate-600 px-20
        first:pl-0 last:border-r-0 last:pr-0 max-xl:flex-col max-xl:items-start`}
    >
      <div className="flex flex-col gap-4">
        <span className={cx("font-medium", { positive: !showUsdWithoutSign && usd !== undefined && usd > 0n })}>
          {tooltipText ? (
            <StandardTooltip handle={amount} handleClassName="numbers" renderContent={renderTooltipContent} />
          ) : (
            amount
          )}
        </span>
        <span className="text-body-small text-typography-secondary">{title}</span>
      </div>
      {onButtonClick && (
        <div className="max-xl:w-full">
          <Button
            variant="secondary"
            disabled={usd === undefined || usd <= 0n}
            onClick={onButtonClick}
            className="max-xl:w-full"
          >
            {buttonText}
          </Button>
        </div>
      )}
    </div>
  );
}
