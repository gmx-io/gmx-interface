import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it } from "vitest";

import { SelectorBase, useSelectorClose } from "components/SelectorBase/SelectorBase";

import { useCursorInsideTradebox } from "../hooks/useCursorInsideTradebox";

afterEach(cleanup);

function MarketList() {
  const close = useSelectorClose();
  return <input onKeyDown={close} />;
}

function TradePage() {
  const formRef = useRef<HTMLFormElement>(null);
  const isCursorInside = useCursorInsideTradebox(formRef);

  return (
    <>
      <SelectorBase label="Market" modalLabel="Market" qa="market">
        <MarketList />
      </SelectorBase>
      <form ref={formRef}>{String(isCursorInside)}</form>
    </>
  );
}

const pressInSearch = (key: string) => fireEvent.keyDown(document.querySelector("input")!, { key });

const STEPS = {
  enter: (form: HTMLFormElement) => fireEvent.mouseEnter(form),
  leave: (form: HTMLFormElement) => fireEvent.mouseLeave(form),
  move: (form: HTMLFormElement) => fireEvent.mouseMove(form),
  press: (form: HTMLFormElement) => fireEvent.mouseDown(form),
  focus: (form: HTMLFormElement) => fireEvent.focusIn(form),
  submit: () => fireEvent.keyDown(document.body, { key: "Enter" }),
  openSearch: () => fireEvent.click(document.querySelector('[data-qa="market-button"]')!),
  closeSearch: () => pressInSearch("Escape"),
  pickMarket: () => pressInSearch("Enter"),
};

it.each([
  ["enter", true],
  ["enter leave", false],
  ["enter submit", true],
  ["enter openSearch closeSearch", true],
  ["enter openSearch pickMarket", false],
  ["enter openSearch leave pickMarket enter", false],
  ["enter openSearch pickMarket move", true],
  ["enter openSearch pickMarket press", true],
  ["enter openSearch pickMarket focus", true],
])("%s → next Enter submits an order: %s TRD-368", (steps, isInside) => {
  const form = render(<TradePage />).container.querySelector("form")!;

  steps.split(" ").forEach((step) => STEPS[step as keyof typeof STEPS](form));

  expect(form.textContent).toBe(String(isInside));
});
