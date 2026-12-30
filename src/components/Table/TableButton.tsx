import cx from "classnames";
import type { ComponentProps } from "react";

import Button from "components/Button/Button";

type Props = Omit<ComponentProps<typeof Button>, "variant" | "size" | "to"> & {
  /** The selected one is blue, the others are grey. */
  isSelected: boolean;
};

/**
 * A 28px button in a table cell for choosing something, like a period. The dotted line is only for tooltips.
 */
export function TableButton({ isSelected, className, ...props }: Props) {
  return (
    <Button
      {...props}
      variant={isSelected ? "primary" : "secondary"}
      aria-pressed={isSelected}
      className={cx(
        "!min-h-28 whitespace-nowrap !px-10 !py-6",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300",
        className
      )}
    />
  );
}
