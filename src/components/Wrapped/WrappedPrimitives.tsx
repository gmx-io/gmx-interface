import cx from "classnames";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import "./Wrapped.css";

export function WrappedTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "inline-flex items-center gap-6 rounded-full border-[1.5px] border-[#3b62f6] px-16 py-8 text-15 font-medium text-[#eef0ff]",
        "bg-[radial-gradient(ellipse_at_50%_0%,#161d5c_0%,#0b1033_100%)]",
        className
      )}
    >
      {children}
    </div>
  );
}

export function WrappedLead({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("wrapped-gradient-text text-[32px] font-medium leading-[1.2] tracking-[-0.02em]", className)}>
      {children}
    </div>
  );
}

export function WrappedValue({
  children,
  tone,
  size = "large",
  className,
}: {
  children: ReactNode;
  tone?: "positive";
  size?: "large" | "medium";
  className?: string;
}) {
  return (
    <div
      className={cx(
        tone === "positive" ? "wrapped-positive-text" : "wrapped-gradient-text",
        "font-bold leading-[1.05] tracking-[-0.02em]",
        size === "large" ? "text-[64px] sm:text-[80px]" : "text-[48px] sm:text-[56px]",
        className
      )}
    >
      {children}
    </div>
  );
}

export function WrappedCaption({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-16 leading-[1.6] text-[#dce0ff]", className)}>{children}</div>;
}

type PillVariant = "light" | "primary" | "ghost";

const PILL_VARIANT_CLASS: Record<PillVariant, string> = {
  light:
    "bg-[#dce0ff] text-[#08134e] shadow-[inset_0_1px_1px_#ffffffa3,inset_0_-1px_2px_#9faae3,0_0_12px_#fafafa3d] hover:bg-[#eef0ff]",
  primary: "bg-[#2d42fc] text-[#eef0ff] hover:bg-[#4355ff]",
  ghost: "border border-[#fafafa3d] bg-[#fafafa24] text-[#eef0ff] hover:bg-[#fafafa33]",
};

export function WrappedPillButton({
  variant = "light",
  icon,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: PillVariant; icon?: ReactNode }) {
  return (
    <button
      type="button"
      className={cx(
        "inline-flex items-center justify-center gap-8 rounded-full px-24 py-14 text-16 font-medium leading-1 transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-50",
        PILL_VARIANT_CLASS[variant],
        className
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}
