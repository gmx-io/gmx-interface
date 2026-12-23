import { t } from "@lingui/macro";
import cx from "classnames";
import { createContext, ReactNode, useContext, useState } from "react";
import { Link } from "react-router-dom";

import { AnnouncementVariant } from "config/events";
import { useBreakpoints } from "lib/useBreakpoints";

import AlertIcon from "img/ic_alert.svg?react";
import CheckCircleIcon from "img/ic_check_circle.svg?react";
import ChevronDownIcon from "img/ic_chevron_down.svg?react";
import ChevronLeftIcon from "img/ic_chevron_left.svg?react";
import ChevronRightIcon from "img/ic_chevron_right.svg?react";
import CloseIcon from "img/ic_close.svg?react";
import MessageIcon from "img/ic_message.svg?react";

/**
 * Where a message shows. "toast" is the floating top-right card. On the Trade page news sits in the
 * side menu ("menu") or in a one-line strip under the market row on phones and tablets ("strip"), and
 * outage warnings and funds notices sit in a bar under the market row on every screen ("bar").
 */
export type AnnouncementPlacement = "toast" | "menu" | "strip" | "bar";

export type AnnouncementPager = {
  index: number;
  count: number;
  onPrev: () => void;
  onNext: () => void;
};

const AnnouncementPlacementContext = createContext<{ placement: AnnouncementPlacement; pager?: AnnouncementPager }>({
  placement: "toast",
});

export const AnnouncementPlacementProvider = AnnouncementPlacementContext.Provider;

export type AnnouncementFooterLinkData = {
  text: ReactNode;
  to?: string;
  href?: string;
  onClick?: () => void;
};

type AnnouncementBannerProps = {
  variant?: AnnouncementVariant;
  headerLabel: ReactNode;
  headerIcon?: "info" | "alert" | "success" | ReactNode;
  onClose?: () => void;
  children: ReactNode;
  footerLink?: AnnouncementFooterLinkData;
  footerContent?: ReactNode;
  dots?: {
    count: number;
    activeIndex: number;
    onDotClick?: (index: number) => void;
  };
  onPointerEnter?: (event: React.PointerEvent) => void;
  onPointerLeave?: (event: React.PointerEvent) => void;
  className?: string;
  truncateHeader?: boolean;
};

const variantContainerClass: Record<AnnouncementVariant, string> = {
  info: "bg-cold-blue-900/90",
  warning: "bg-yellow-900/90",
  error: "bg-red-900/90",
  success: "bg-green-900/90",
};

const variantDividerClass: Record<AnnouncementVariant, string> = {
  info: "shadow-[inset_0_-0.5px_0_0_rgb(var(--color-stroke-primary-raw))]",
  warning: "shadow-[inset_0_-0.5px_0_0_rgba(255,255,255,0.08)]",
  error: "shadow-[inset_0_-0.5px_0_0_rgba(255,255,255,0.08)]",
  success: "shadow-[inset_0_-0.5px_0_0_rgba(255,255,255,0.08)]",
};

const variantBorderClass: Record<AnnouncementVariant, string> = {
  info: "shadow-[inset_0_0_0_0.5px_rgb(var(--color-stroke-primary-raw)),0px_8px_40px_-8px_rgba(9,10,20,0.4)]",
  warning: "shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.08),0px_8px_40px_-8px_rgba(9,10,20,0.4)]",
  error: "shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.08),0px_8px_40px_-8px_rgba(9,10,20,0.4)]",
  success: "shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.08),0px_8px_40px_-8px_rgba(9,10,20,0.4)]",
};

const variantAccentTextClass: Record<AnnouncementVariant, string> = {
  info: "text-blue-300",
  warning: "text-yellow-300",
  error: "text-red-100",
  success: "text-green-300",
};

// links inside the message text, in every look
const TEXT_LINK_CLASS = "[&_a:hover]:!underline [&_a]:!text-blue-300 [&_a]:!no-underline";

const variantDotActiveClass: Record<AnnouncementVariant, string> = {
  info: "bg-blue-300",
  warning: "bg-yellow-300",
  error: "bg-red-100",
  success: "bg-green-300",
};

const variantDotInactiveClass: Record<AnnouncementVariant, string> = {
  info: "bg-blue-300/30 group-hover:bg-blue-300/60",
  warning: "bg-yellow-300/30 group-hover:bg-yellow-300/60",
  error: "bg-red-100/30 group-hover:bg-red-100/60",
  success: "bg-green-300/30 group-hover:bg-green-300/60",
};

function HeaderIcon({ kind, className }: { kind: "info" | "alert" | "success" | ReactNode; className: string }) {
  if (kind === "info") return <MessageIcon className={className} />;
  if (kind === "alert") return <AlertIcon className={className} />;
  if (kind === "success") return <CheckCircleIcon className={className} />;
  return <span className={className}>{kind}</span>;
}

export function AnnouncementBanner({
  variant = "info",
  headerLabel,
  headerIcon,
  onClose,
  children,
  footerLink,
  footerContent,
  dots,
  onPointerEnter,
  onPointerLeave,
  className,
  truncateHeader = true,
}: AnnouncementBannerProps) {
  const { placement, pager } = useContext(AnnouncementPlacementContext);
  const accentText = variantAccentTextClass[variant];
  // the header icon colour, shared by the floating card and the compact looks
  const iconClass = accentText;

  if (placement !== "toast") {
    return (
      <CompactAnnouncement
        placement={placement}
        pager={pager}
        variant={variant}
        iconClass={iconClass}
        headerLabel={headerLabel}
        headerIcon={headerIcon}
        onClose={onClose}
        footer={footerContent ?? (footerLink ? <AnnouncementFooterLink variant={variant} link={footerLink} /> : null)}
      >
        {children}
      </CompactAnnouncement>
    );
  }

  return (
    <div
      className={cx(
        "w-[400px] max-w-full transform-gpu overflow-hidden rounded-12 backdrop-blur-[8px]",
        variantContainerClass[variant],
        variantBorderClass[variant],
        className
      )}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      data-qa="announcement-banner"
    >
      <div className={cx("flex items-center justify-between gap-8 p-12", variantDividerClass[variant])}>
        <div className="flex min-w-0 items-center gap-8">
          {headerIcon !== undefined && <HeaderIcon kind={headerIcon} className={cx("size-20 shrink-0", iconClass)} />}
          <div
            className={cx(
              "text-body-medium font-medium text-typography-primary",
              truncateHeader ? "truncate" : "break-words"
            )}
          >
            {headerLabel}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 cursor-pointer text-typography-secondary hover:text-typography-primary"
            data-qa="announcement-banner-close"
            aria-label={t`Close`}
          >
            <CloseIcon className="size-20" />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-4 p-12">
        <div className={cx("text-body-medium leading-[1.3] text-typography-primary", TEXT_LINK_CLASS)}>{children}</div>

        {(footerLink || footerContent || dots) && (
          <div className="flex items-center justify-between gap-12 pr-4">
            {footerContent ?? (footerLink ? <AnnouncementFooterLink variant={variant} link={footerLink} /> : <span />)}
            {dots && dots.count > 1 && (
              <Dots
                count={dots.count}
                activeIndex={dots.activeIndex}
                onDotClick={dots.onDotClick}
                activeClass={variantDotActiveClass[variant]}
                inactiveClass={variantDotInactiveClass[variant]}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const COMPACT_BODY_CLASS = cx("break-words [&_br]:hidden", TEXT_LINK_CLASS);
// The compact looks hide line breaks, so a link that came right after one (the funds notice's
// "Close positions") would stick to the text: it goes on its own line when the text is stacked,
// and follows the text with a gap when the text runs in one line
const STACKED_BODY_CLASS = cx(COMPACT_BODY_CLASS, "[&_br+a]:mt-8 [&_br+a]:block [&_br+a]:w-fit");
const INLINE_BODY_CLASS = cx(COMPACT_BODY_CLASS, "[&_br+a]:ml-8");

function CompactAnnouncement({
  placement,
  pager,
  variant,
  iconClass,
  headerLabel,
  headerIcon,
  onClose,
  footer,
  children,
}: {
  placement: Exclude<AnnouncementPlacement, "toast">;
  pager: AnnouncementPager | undefined;
  variant: AnnouncementVariant;
  iconClass: string;
  headerLabel: ReactNode;
  headerIcon: AnnouncementBannerProps["headerIcon"];
  onClose: (() => void) | undefined;
  footer: ReactNode;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { isMobile } = useBreakpoints();

  const closeButton = onClose ? (
    <button
      type="button"
      onClick={onClose}
      className="flex size-28 shrink-0 items-center justify-center rounded-4 text-typography-secondary hover:text-typography-primary"
      data-qa="announcement-banner-close"
      aria-label={t`Close`}
    >
      <CloseIcon className="size-16" />
    </button>
  ) : null;

  if (placement === "menu") {
    return (
      <div
        className={cx(
          "relative w-full rounded-8",
          // the border is drawn just inside the edge, above both parts: the side menu cuts off anything outside it
          "after:pointer-events-none after:absolute after:inset-0 after:rounded-8 after:shadow-[inset_0_0_0_0.5px_rgb(var(--color-stroke-primary-raw))]",
          // two tones: the headline part is lighter, ‹ 1/3 › sits on the darker band under it
          pager ? "bg-slate-900" : "bg-slate-800"
        )}
        data-qa="announcement-banner"
        data-placement="menu"
      >
        <div className="rounded-8 bg-slate-800">
          <div className={cx("flex items-start pl-12 pr-8 pt-8", !footer && !children && "pb-8")}>
            <div className="text-body-small line-clamp-4 min-w-0 flex-1 break-words font-medium text-typography-primary">
              {headerLabel}
            </div>
            {/* the × sits 8 px from the corner, its click area stays 28 px */}
            {closeButton && <div className="-m-6 shrink-0">{closeButton}</div>}
          </div>
          {/* the menu card shows only the headline and its link, where the text opens; a message without
              a link shows its text here instead, or it couldn't be read anywhere on the Trade page */}
          {footer ? (
            <div className="pb-8 pl-12 pr-8 pt-4">{footer}</div>
          ) : (
            children && (
              <div className={cx("text-body-small pb-8 pl-12 pr-8 pt-4 text-typography-secondary", STACKED_BODY_CLASS)}>
                {children}
              </div>
            )
          )}
        </div>
        {pager && <Pager pager={pager} className="w-full justify-between" />}
      </div>
    );
  }

  if (placement === "strip") {
    return (
      <div
        className="w-full rounded-8 bg-slate-900 shadow-[inset_0_0_0_0.5px_rgb(var(--color-stroke-primary-raw))]"
        data-qa="announcement-banner"
        data-placement="strip"
      >
        <div className="flex items-center gap-8 py-2 pl-12 pr-2">
          <button
            type="button"
            onClick={() => setIsOpen((value) => !value)}
            aria-expanded={isOpen}
            className="flex min-w-0 flex-1 items-center gap-8 py-6 text-left"
          >
            {headerIcon !== undefined && <HeaderIcon kind={headerIcon} className={cx("size-16 shrink-0", iconClass)} />}
            {/* one line until it is opened, so every strip has the same height and paging never moves the chart;
                open, the headline shows in full and the arrow follows its last word */}
            <span
              className={cx(
                "text-body-small min-w-0 font-medium text-typography-primary",
                isOpen ? "break-words" : "truncate"
              )}
            >
              {headerLabel}
              {isOpen && <ChevronDownIcon className="ml-8 inline size-12 rotate-180 text-typography-secondary" />}
            </span>
            {!isOpen && <ChevronDownIcon className="size-12 shrink-0 text-typography-secondary" />}
          </button>
          {pager && <Pager pager={pager} />}
          {closeButton}
        </div>
        {isOpen && (
          <div className="text-body-small flex flex-col items-start gap-8 px-12 pb-10 text-typography-secondary">
            <div className={STACKED_BODY_CLASS}>{children}</div>
            {footer}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={cx(
        "w-full rounded-8 shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.08)]",
        variantContainerClass[variant]
      )}
      data-qa="announcement-banner"
      data-placement="bar"
      role="status"
    >
      <div className="flex items-start gap-8 py-2 pl-12 pr-2">
        {headerIcon !== undefined && (
          <HeaderIcon kind={headerIcon} className={cx("mt-8 size-16 shrink-0", iconClass)} />
        )}
        <div className="text-body-small flex min-w-0 flex-1 flex-wrap items-baseline gap-x-8 gap-y-2 py-6 text-typography-primary">
          <span className="font-medium">{headerLabel}</span>
          {!isMobile && <div className={cx("min-w-0", INLINE_BODY_CLASS)}>{children}</div>}
          {!isMobile && footer}
        </div>
        {pager && <Pager pager={pager} />}
        {closeButton}
      </div>
      {isMobile && (
        // on phones the text gets the full width under the title row, like the news strip when it is open
        <div className="text-body-small flex flex-col items-start gap-8 pb-10 pl-12 pr-12 text-typography-primary">
          <div className={STACKED_BODY_CLASS}>{children}</div>
          {footer}
        </div>
      )}
    </div>
  );
}

function Pager({ pager, className }: { pager: AnnouncementPager; className?: string }) {
  // aria-disabled instead of disabled: at the first and last item the button keeps keyboard focus
  const buttonClass =
    "flex size-28 items-center justify-center rounded-4 hover:text-typography-primary aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:text-typography-secondary";
  const isFirst = pager.index <= 0;
  const isLast = pager.index >= pager.count - 1;

  return (
    <div
      className={cx("text-body-small flex shrink-0 items-center text-typography-secondary", className)}
      data-qa="announcement-pager"
    >
      <button
        type="button"
        onClick={isFirst ? undefined : pager.onPrev}
        aria-disabled={isFirst}
        data-pager="prev"
        className={buttonClass}
        aria-label={t`Previous`}
      >
        <ChevronLeftIcon className="size-14" />
      </button>
      <span className="min-w-[24px] text-center tabular-nums">
        {pager.index + 1}/{pager.count}
      </span>
      <button
        type="button"
        onClick={isLast ? undefined : pager.onNext}
        aria-disabled={isLast}
        data-pager="next"
        className={buttonClass}
        aria-label={t`Next`}
      >
        <ChevronRightIcon className="size-14" />
      </button>
    </div>
  );
}

export function AnnouncementFooterLink({
  variant,
  link,
  isSecondary = false,
}: {
  variant: AnnouncementVariant;
  link: AnnouncementFooterLinkData;
  isSecondary?: boolean;
}) {
  const { placement } = useContext(AnnouncementPlacementContext);
  const className = cx(
    "group -my-4 inline-flex items-center gap-4 py-4 font-medium",
    placement === "toast" ? "text-body-medium" : "text-body-small",
    isSecondary ? "text-typography-secondary hover:text-typography-primary" : variantAccentTextClass[variant]
  );
  const content = (
    <>
      <span className="group-hover:underline">{link.text}</span>
      {/* the side-menu card is narrow: a link that wraps would leave the arrow on its own at the edge */}
      {placement !== "menu" && (
        <span aria-hidden className="transition-transform group-hover:translate-x-2">
          →
        </span>
      )}
    </>
  );

  if (link.to) {
    return (
      <Link to={link.to} className={className} onClick={link.onClick}>
        {content}
      </Link>
    );
  }
  if (link.href) {
    return (
      <a href={link.href} className={className} onClick={link.onClick} target="_blank" rel="noopener noreferrer">
        {content}
      </a>
    );
  }
  return (
    <button type="button" className={className} onClick={link.onClick}>
      {content}
    </button>
  );
}

function Dots({
  count,
  activeIndex,
  onDotClick,
  activeClass,
  inactiveClass,
}: {
  count: number;
  activeIndex: number;
  onDotClick?: (index: number) => void;
  activeClass: string;
  inactiveClass: string;
}) {
  return (
    <div className="-mr-3 flex items-center">
      {Array.from({ length: count }).map((_, i) => {
        const isActive = i === activeIndex;
        const dotClass = cx("block size-8 rounded-full transition-colors", isActive ? activeClass : inactiveClass);
        if (onDotClick) {
          return (
            <button
              key={i}
              type="button"
              onClick={() => onDotClick(i)}
              className={cx("group flex p-3", isActive ? "cursor-default" : "cursor-pointer")}
              aria-label={t`Go to slide ${i + 1}`}
              aria-current={isActive}
            >
              <span className={dotClass} />
            </button>
          );
        }
        return <span key={i} className={cx(dotClass, "mx-3")} aria-hidden />;
      })}
    </div>
  );
}
