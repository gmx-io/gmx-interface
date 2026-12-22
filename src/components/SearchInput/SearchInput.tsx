import { t } from "@lingui/macro";
import cx from "classnames";
import React, { useCallback, useState } from "react";
import { useMedia } from "react-use";

import { useOutsideClick } from "lib/useOutsideClick";

import Button from "components/Button/Button";

import CrossIconComponent from "img/cross.svg?react";
import SearchIconComponent from "img/search.svg?react";

type Props = {
  value: string;
  setValue: (value: string) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  className?: string;
  placeholder?: string;
  /**
   * If not provided, will be set to false on small screens
   */
  autoFocus?: boolean;
  qa?: string;
  noBorder?: boolean;
  maxLength?: number;
  inputRef?: React.RefObject<HTMLInputElement>;
  hint?: React.ReactNode;
};

export default function SearchInput({
  value,
  setValue,
  onKeyDown,
  className,
  placeholder,
  autoFocus,
  qa = "token-search-input",
  noBorder,
  maxLength,
  inputRef: externalInputRef,
  hint,
}: Props) {
  const isSmallerScreen = useMedia("(max-width: 700px)");
  const localInputRef = React.useRef<HTMLInputElement>(null);
  const inputRef = externalInputRef ?? localInputRef;
  const containerRef = React.useRef<HTMLDivElement>(null);

  const [isFocused, setIsFocused] = useState(false);

  const handleFocus = useCallback(() => {
    setIsFocused(true);
  }, [setIsFocused]);

  const handleBlur = useCallback(() => {
    setIsFocused(false);
  }, [setIsFocused]);

  useOutsideClick(containerRef, handleBlur);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value);
    },
    [setValue]
  );

  const handleClear = useCallback(() => {
    setValue("");
    inputRef.current?.focus();
  }, [inputRef, setValue]);

  const handleClick = useCallback(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  return (
    <div className={cx("relative flex h-32 grow cursor-pointer items-center", className)} ref={containerRef}>
      <div className="absolute top-0 flex h-full items-center px-8">
        <SearchIconComponent
          height={18}
          width={18}
          onClick={handleClick}
          className={cx("relative p-2 text-typography-secondary")}
        />
      </div>
      <input
        ref={inputRef}
        data-qa={qa}
        type="text"
        placeholder={placeholder ?? t`Search`}
        value={value}
        onChange={handleChange}
        onKeyDown={onKeyDown}
        onFocus={handleFocus}
        autoFocus={autoFocus ?? !isSmallerScreen}
        maxLength={maxLength}
        className={cx(
          "block h-full w-full rounded-8 bg-slate-800 p-[6.5px] pl-32 pr-32 text-[13px] leading-1 placeholder-slate-100 hover:bg-fill-surfaceElevatedHover",
          {
            border: !noBorder,
            "border-blue-300": isFocused && !noBorder,
            "border-slate-800": !isFocused && !noBorder,
          }
        )}
      />
      {value && (
        <Button
          onClick={handleClear}
          variant="ghost"
          className="!absolute right-8 top-[50%] !h-24 !min-h-0 !w-24 -translate-y-1/2 !p-0"
        >
          <CrossIconComponent
            className={cx("w-16", {
              "text-typography-secondary": !isFocused,
              "text-typography-primary": isFocused,
            })}
          />
        </Button>
      )}
      {!value && hint && (
        <div className="pointer-events-none absolute right-8 top-1/2 flex -translate-y-1/2">{hint}</div>
      )}
    </div>
  );
}
