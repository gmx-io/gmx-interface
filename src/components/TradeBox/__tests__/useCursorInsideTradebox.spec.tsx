import { cleanup, fireEvent, render } from "@testing-library/react";
import { type FocusEvent, useRef, useState } from "react";
import { afterEach, expect, it } from "vitest";

import { SlideModal } from "components/Modal/SlideModal";
import { SelectorBase, useSelectorClose } from "components/SelectorBase/SelectorBase";
import { useTradeShortcuts } from "components/TradeShortcuts/useTradeShortcuts";

import { useCursorInsideTradebox } from "../hooks/useCursorInsideTradebox";

afterEach(cleanup);

const doNothing = () => undefined;
const SHORTCUTS = { NextPosition: doNothing, PreviousPosition: doNothing, OpenShortcutList: doNothing };

// A tooltip returns the focus to its control after it closes
const returnFocus = ({ currentTarget }: FocusEvent<HTMLElement>) => currentTarget.focus();

function MarketList() {
  const close = useSelectorClose();
  return <input data-qa="search" onKeyDown={close} />;
}

function TokenDialog() {
  const [isVisible, setIsVisible] = useState(false);

  return (
    <>
      <button data-qa="token-button" onClick={() => setIsVisible(true)} />
      <SlideModal isVisible={isVisible} setIsVisible={setIsVisible}>
        <input data-qa="search" onKeyDown={() => setIsVisible(false)} />
      </SlideModal>
    </>
  );
}

function TradePage() {
  const formRef = useRef<HTMLFormElement>(null);
  const isCursorInside = useCursorInsideTradebox(formRef);

  useTradeShortcuts(SHORTCUTS);

  return (
    <>
      <SelectorBase label="Market" modalLabel="Market" qa="market">
        <MarketList />
      </SelectorBase>
      <TokenDialog />
      <button data-qa="long" />
      <span data-qa="position" tabIndex={0} />
      <form ref={formRef}>
        {String(isCursorInside)}
        <input data-qa="amount" />
        <span data-qa="hint" tabIndex={0} onBlur={returnFocus} />
        <button data-qa="submit" type="button" />
      </form>
    </>
  );
}

const cursor = { clientX: 0, clientY: 0 };

const byQa = (qa: string) => document.querySelector<HTMLElement>(`[data-qa="${qa}"]`)!;
const press = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key });
const moveBy = (x: number, y: number, target: Element) => {
  cursor.clientX += x;
  cursor.clientY += y;
  fireEvent.mouseMove(target, cursor);
};

const tabTo = (qa: string) => {
  press("Tab");
  byQa(qa).focus();
};

const STEPS = {
  enter: (form: Element) => {
    fireEvent.mouseEnter(form);
    moveBy(0, 0, form);
  },
  leave: (form: Element) => fireEvent.mouseLeave(form),
  moveX: (form: Element) => moveBy(1, 0, form),
  moveY: (form: Element) => moveBy(0, 1, form),
  moveOutside: () => moveBy(1, 0, document.body),
  // The size slider stops the event on the document while it is dragged
  dragSlider: (form: Element) => {
    document.addEventListener("mousemove", (event) => event.stopPropagation(), { once: true });
    moveBy(1, 0, form);
  },
  // WebKit sends a mousemove when the page scrolls under a cursor that rests
  rest: (form: Element) => moveBy(0, 0, form),
  click: (form: Element) => fireEvent.mouseDown(form),
  clickLong: () => byQa("long").focus(),
  tabToAmount: () => tabTo("amount"),
  tabToHint: () => tabTo("hint"),
  tabToSubmit: () => tabTo("submit"),
  tabToPosition: () => tabTo("position"),
  submit: () => press("Enter"),
  next: () => press("]"),
  previous: () => press("["),
  typeBracket: () => press("]", byQa("amount")),
  openShortcuts: () => press("?"),
  openList: () => fireEvent.click(byQa("market-button")),
  openDialog: () => fireEvent.click(byQa("token-button")),
  close: () => press("Escape", byQa("search")),
  pick: () => press("Enter", byQa("search")),
  pickBySpace: () => press(" ", byQa("search")),
};

it.each([
  ["enter", true],
  ["enter leave", false],
  ["enter submit", true],
  ["enter openList close", true],
  ["enter openList pick", false],
  ["enter openList pickBySpace", false],
  ["enter openList leave pick enter", false],
  ["enter openDialog close", true],
  ["enter openDialog pick", false],
  ["enter openDialog moveOutside pick rest", false],
  ["enter next", false],
  ["enter previous", false],
  ["enter typeBracket", true],
  ["enter openShortcuts", true],
  ["enter next rest", false],
  ["enter dragSlider next rest", false],
  ["enter next moveOutside", false],
  ["enter next moveX", true],
  ["enter next moveY", true],
  ["enter next click", true],
  ["enter next tabToAmount", true],
  ["enter next tabToPosition", false],
  ["enter tabToHint", true],
  ["enter tabToHint next", false],
  ["clickLong", true],
  ["clickLong next", false],
  ["tabToSubmit", true],
  ["tabToSubmit next", false],
  ["tabToSubmit previous", false],
  ["enter tabToSubmit next", false],
  ["tabToSubmit openShortcuts", true],
  ["tabToSubmit next tabToSubmit", true],
])("%s → next Enter submits an order or presses a button: %s TRD-368", (steps, isActive) => {
  const form = render(<TradePage />).container.querySelector("form")!;

  steps.split(" ").forEach((step) => STEPS[step as keyof typeof STEPS](form));

  expect(form.textContent === "true" || document.activeElement instanceof HTMLButtonElement).toBe(isActive);
});
