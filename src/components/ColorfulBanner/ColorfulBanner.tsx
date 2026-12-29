import cx from "classnames";
import { useCallback } from "react";

import ButtonLink from "components/Button/ButtonLink";

import ChevronRightIcon from "img/ic_chevron_right.svg?react";
import CloseIcon from "img/ic_close.svg?react";

const colorSchemas = {
  green: {
    border: "border-l-green-700",
    bg: "bg-green-600",
    icon: "text-green-text",
    linkText: "text-green-text",
    accent: "[--colorful-banner-accent-color:var(--color-green-text)]",
  },
  red: {
    border: "border-l-red-500",
    bg: "bg-red-900",
    icon: "text-red-text",
    linkText: "text-red-text",
    accent: "[--colorful-banner-accent-color:var(--color-red-text)]",
  },
  blue: {
    border: "border-l-blue-300",
    icon: "text-blue-text",
    linkText: "text-blue-text",
    bg: "bg-blue-300 bg-opacity-20",
    accent: "[--colorful-banner-accent-color:var(--color-blue-text)]",
  },
  yellow: {
    border: "border-l-yellow-300",
    // icon in the orange warning text colour (3:1+ on the tint); text and links inside the banner use yellow-text
    icon: "text-warning-text",
    linkText: "text-yellow-text",
    bg: "bg-yellow-300 bg-opacity-20",
    accent: "[--colorful-banner-accent-color:var(--color-yellow-text)]",
  },
};

export function ColorfulBanner({
  children,
  icon: Icon,
  onClose,
  onClick,
  withBorder = true,
  className,
  color = "blue",
}: {
  children: React.ReactNode;
  icon?: React.FunctionComponent<React.SVGProps<SVGSVGElement>>;
  withBorder?: boolean;
  color?: keyof typeof colorSchemas;
  onClose?: () => void;
  onClick?: () => void;
  className?: string;
}) {
  const handleClose = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onClose?.();
    },
    [onClose]
  );

  return (
    <div
      className={cx(
        "flex justify-between gap-8 rounded-8 border-l-2 p-12 text-13 leading-[1.3] text-typography-primary",
        withBorder && colorSchemas[color].border,
        colorSchemas[color].bg,
        colorSchemas[color].accent,
        className
      )}
      onClick={onClick}
    >
      <div className="flex min-w-0 grow items-center gap-8">
        {Icon && (
          <div className={cx("shrink-0 text-20", colorSchemas[color].icon)}>
            <Icon className="size-20 p-[1.25px]" />
          </div>
        )}
        <div className="min-w-0 grow">{children}</div>
      </div>
      {onClose && (
        <button
          className={cx("h-fit shrink-0 p-2 text-typography-secondary hover:text-typography-primary")}
          onClick={handleClose}
        >
          <CloseIcon className="size-16" />
        </button>
      )}
    </div>
  );
}

export const ColorfulButtonLink = ({
  children,
  to,
  onClick,
  color = "blue",
  newTab,
  disabled,
}: {
  children: React.ReactNode;
  to?: string;
  onClick?: () => void;
  color?: keyof typeof colorSchemas;
  newTab?: boolean;
  disabled?: boolean;
}) => {
  const className = cx("mt-4 flex items-center gap-4 font-medium", colorSchemas[color].linkText, {
    "cursor-not-allowed opacity-50": disabled,
  });

  if (to) {
    return (
      <ButtonLink className={className} to={to} onClick={onClick} newTab={newTab}>
        {children}

        <ChevronRightIcon className="size-12" />
      </ButtonLink>
    );
  }

  return (
    <button className={className} onClick={onClick} disabled={disabled} type="button">
      {children}

      <ChevronRightIcon className="size-12" />
    </button>
  );
};
