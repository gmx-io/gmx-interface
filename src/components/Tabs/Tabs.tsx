import cx from "classnames";
import { ReactNode, useEffect, useRef } from "react";

import NestedTab from "./NestedTab";
import RegularTab from "./RegularTab";
import { isNestedOption, Option, BaseOptionValue } from "./types";

import "./Tabs.css";

type Props<V extends BaseOptionValue> = {
  options: Option<V>[];
  selectedValue: V | undefined;
  onChange?: (value: V) => void;
  type?: "inline" | "block" | "inline-primary" | "underline" | "pill";
  className?: string;
  tabsWrapperClassName?: string;
  regularOptionClassname?: string;
  qa?: string;
  rightContent?: ReactNode;
};

export default function Tabs<V extends string | number>({
  options,
  selectedValue,
  onChange,
  type = "block",
  className,
  tabsWrapperClassName,
  regularOptionClassname,
  qa,
  rightContent,
}: Props<V>) {
  const tabsRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((opt) =>
    isNestedOption(opt) ? opt.options.some((subOpt) => subOpt.value === selectedValue) : opt.value === selectedValue
  );

  useEffect(() => {
    const tabs = tabsRef.current;
    const scrollContainer = type === "block" && tabs ? getHorizontalScrollContainer(tabs) : undefined;

    if (!tabs || !scrollContainer) {
      return;
    }

    const scrollSelectedTabIntoView = () => {
      const selectedTab = tabs.children[selectedIndex];

      if (!selectedTab) {
        return;
      }

      const containerRect = scrollContainer.getBoundingClientRect();
      const selectedTabRect = selectedTab.getBoundingClientRect();

      if (selectedTabRect.left < containerRect.left) {
        scrollContainer.scrollLeft -= containerRect.left - selectedTabRect.left;
      } else if (selectedTabRect.right > containerRect.right) {
        scrollContainer.scrollLeft += selectedTabRect.right - containerRect.right;
      }
    };

    scrollSelectedTabIntoView();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    // labels grow after mount (translations, count badges) and can push the selected tab out of view
    const resizeObserver = new ResizeObserver(scrollSelectedTabIntoView);
    resizeObserver.observe(scrollContainer);
    Array.from(tabs.children).forEach((tab) => resizeObserver.observe(tab));

    return () => resizeObserver.disconnect();
  }, [type, selectedIndex, options.length]);

  return (
    <div
      data-qa={qa}
      className={cx(
        "flex items-center justify-between",
        {
          // min-w-min keeps the bar background under every tab when they don't fit, e.g. long translations
          "min-w-min rounded-t-8 border-b-1/2 border-b-slate-600": type === "block",
        },
        className
      )}
    >
      <div
        ref={tabsRef}
        className={cx(
          "flex w-full",
          {
            "gap-8": type === "inline" || type === "inline-primary" || type === "pill",
            "-mx-6": type === "underline",
          },
          tabsWrapperClassName
        )}
      >
        {options.map((opt) =>
          isNestedOption(opt) ? (
            <NestedTab
              key={opt.label?.toString()}
              option={opt}
              selectedValue={selectedValue}
              onOptionClick={onChange}
              commonOptionClassname={regularOptionClassname}
              type={type}
            />
          ) : (
            <RegularTab
              key={opt.value}
              option={opt}
              selectedValue={selectedValue}
              onOptionClick={onChange}
              regularOptionClassname={regularOptionClassname}
              type={type}
            />
          )
        )}
      </div>

      {rightContent}
    </div>
  );
}

function getHorizontalScrollContainer(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node && node !== document.body; node = node.parentElement) {
    const { overflowX } = getComputedStyle(node);

    if (overflowX === "auto" || overflowX === "scroll") {
      return node;
    }

    if (overflowX !== "visible") {
      return undefined;
    }
  }

  return undefined;
}
