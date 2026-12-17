// Wrapped prototype (design review only): "Create your referral code" in the share window.
// 2026-12-15 PM feedback 5 point 4 + design review "A · Like the position share": the share uses the trader's own
// code, else the code they joined with, else this box offers to make one (same copy as the live position share's
// CreateReferralCode). Dev note: in the app this is the live CreateReferralCode (a transaction with a network fee) and
// useShareReferralCodeState picks the code; here creating is simulated, nothing is sent.
import cx from "classnames";
import { FormEvent, useState } from "react";

import { getCodeError } from "domain/referrals/utils/referralsHelper";
import { helperToast } from "lib/helperToast";

import Button from "components/Button/Button";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipTable, TooltipTableColumn, TooltipText } from "components/Tooltip/TooltipBlocks";

import ReferralsIcon from "img/ic_referrals.svg?react";

import { wrapped } from "./store";

const TIERS = [
  ["Tier 1", "5%", "5%"],
  ["Tier 2", "10%", "10%"],
  ["Tier 3", "15%", "10%"],
];

const TIER_COLUMNS: TooltipTableColumn[] = [
  { label: "Tier" },
  { label: "You get back", align: "right" },
  { label: "Friends get off", align: "right" },
];

function renderTiers() {
  return (
    <TooltipContent>
      <TooltipTable columns={TIER_COLUMNS} rows={TIERS} />
      <TooltipText>Higher tiers come with more active traders and weekly volume</TooltipText>
    </TooltipContent>
  );
}

export function ReferralCodeBox({ suggestedCode = "" }: { suggestedCode?: string }) {
  // 2026-12-16 PM feedback 6.1: "Enter referral code" read like typing in someone else's code; now it's "Create your
  // code", filled in with a code from the trader's type, so it's one tap
  const [code, setCode] = useState(suggestedCode);
  const [isCreating, setIsCreating] = useState(false);
  const error = getCodeError(code);
  const trimmed = code.trim();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trimmed || error || isCreating) return;
    setIsCreating(true);
    // the app waits for the transaction here
    window.setTimeout(() => {
      wrapped.createReferralCode(trimmed);
      helperToast.success("Referral code created");
    }, 1200);
  };

  const buttonText = isCreating ? "Creating..." : "Create";

  return (
    <div className="flex flex-col gap-12 rounded-12 bg-white/[0.06] p-12" data-wrapped-interactive>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] font-medium leading-[18px]">Create your code</p>
        <p className="text-[13px] leading-[18px] text-white/60">
          {/* 2026-12-16 PM feedback 6.3: "Read more" left the screen mid-share (and lost the share); the tiers now sit in
          a tooltip. Numbers from the referral docs: tier 1 5%/5%, tier 2 10%/10%, tier 3 15% back / 10% off */}
          Get 5% back and give your community 5% off every trade.{" "}
          <StandardTooltip handle="Higher tiers" renderContent={renderTiers} position="top" /> unlock even more.
        </p>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-6">
        {/* design call: input and button on one row (the position share stacks them), so the sheet stays short */}
        <div className="flex gap-8">
          <label
            className={cx(
              "flex min-w-0 grow cursor-pointer items-center gap-8 rounded-8 border-1/2 bg-white/[0.06] px-8",
              error && "border-red-500"
            )}
            // no outline until there's an error ("border-transparent" isn't in this app's colours)
            style={error ? undefined : { borderColor: "transparent" }}
          >
            <ReferralsIcon className="size-16 shrink-0 text-white/60" />
            <input
              value={code}
              disabled={isCreating}
              placeholder="Type your code"
              aria-label="Your new referral code"
              className="bg-transparent min-w-0 grow p-0 py-2 text-[13px] leading-[13px] placeholder:text-white/50"
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            size="small"
            disabled={!trimmed || Boolean(error) || isCreating}
            className="shrink-0 justify-center"
          >
            {buttonText}
          </Button>
        </div>
        {error && <p className="text-[12px] leading-[16px] text-red-400">{error}</p>}
      </form>
    </div>
  );
}
