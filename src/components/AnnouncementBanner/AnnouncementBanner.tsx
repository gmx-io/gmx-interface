import { t } from "@lingui/macro";
import cx from "classnames";
import { ReactNode } from "react";
import { Link } from "react-router-dom";

import { AnnouncementVariant } from "config/events";

import AlertIcon from "img/ic_alert.svg?react";
import CheckCircleIcon from "img/ic_check_circle.svg?react";
import CloseIcon from "img/ic_close.svg?react";
import MessageIcon from "img/ic_message.svg?react";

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
  info: "text-blue-text",
  warning: "text-yellow-text",
  error: "text-red-text",
  success: "text-green-text",
};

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
  const accentText = variantAccentTextClass[variant];
  // the warning icon is orange (3:1+ on the yellow tint); warning text stays yellow-text
  const iconClass = variant === "warning" ? "text-warning-text" : accentText;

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
        <div className="text-body-medium leading-[1.3] text-typography-primary [&_a:hover]:!underline [&_a]:!text-blue-text [&_a]:!no-underline">
          {children}
        </div>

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

export function AnnouncementFooterLink({
  variant,
  link,
  isSecondary = false,
}: {
  variant: AnnouncementVariant;
  link: AnnouncementFooterLinkData;
  isSecondary?: boolean;
}) {
  const className = cx(
    "group text-body-medium -my-4 inline-flex items-center gap-4 py-4 font-medium",
    isSecondary ? "text-typography-secondary hover:text-typography-primary" : variantAccentTextClass[variant]
  );
  const content = (
    <>
      <span className="group-hover:underline">{link.text}</span>
      <span aria-hidden className="transition-transform group-hover:translate-x-2">
        →
      </span>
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
