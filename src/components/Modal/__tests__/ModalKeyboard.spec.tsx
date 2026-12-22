import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useKey } from "react-use";
import { afterEach, expect, it, vi } from "vitest";

import { DateRangeSelect } from "components/DateRangeSelect/DateRangeSelect";
import { SelectorBase } from "components/SelectorBase/SelectorBase";
import { TableFilterBase } from "components/TableFilterBase/TableFilterBase";

import Modal from "../Modal";
import ModalWithPortal from "../ModalWithPortal";
import { hasOpenModal } from "../useModalKeyboard";

i18n.load("en", {});
i18n.activate("en");

afterEach(cleanup);

it("keeps Enter and Escape on the active dialog until it closes TRD-387", () => {
  const submit = vi.fn();
  const close = vi.fn();
  const closeSelector = vi.fn();
  const dialogs = (covered: boolean) => (
    <Modal isVisible setIsVisible={close} onEnter={submit}>
      <input aria-label="Amount" />
      {covered && (
        <ModalWithPortal isVisible setIsVisible={closeSelector}>
          <input aria-label="Search" />
        </ModalWithPortal>
      )}
    </Modal>
  );
  const view = render(dialogs(false));
  const amount = view.getByLabelText("Amount");

  view.rerender(dialogs(true));
  expect(hasOpenModal()).toBe(true);
  fireEvent.keyDown(document.body, { key: "Enter" });
  fireEvent.keyDown(view.getByLabelText("Search"), { key: "Escape", keyCode: 27 });
  expect(closeSelector).toHaveBeenCalledWith(false);
  expect(close).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(amount.closest("[inert]")).not.toBeNull();

  view.rerender(dialogs(false));
  expect(amount.closest("[inert]")).toBeNull();
  fireEvent.keyDown(amount, { key: "Enter" });
  fireEvent.keyDown(amount, { key: "Enter", repeat: true });
  expect(submit).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: "Enter" });
  expect(submit).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(hasOpenModal()).toBe(false);
});

it("submits from a slider but leaves Enter to buttons and IME input TRD-387", () => {
  const submit = vi.fn();
  const view = render(
    <Modal isVisible setIsVisible={vi.fn()} onEnter={submit}>
      <div role="slider" tabIndex={0} aria-valuenow={50} />
      <button type="button">Withdraw</button>
      <input aria-label="Amount" />
    </Modal>
  );
  const amount = view.getByLabelText("Amount");
  fireEvent.keyDown(amount, { key: "Enter", isComposing: true });
  fireEvent.keyDown(amount, { key: "Enter", isComposing: false, keyCode: 229 });
  fireEvent.keyDown(view.getByText("Withdraw"), { key: "Enter" });
  expect(submit).not.toHaveBeenCalled();

  fireEvent.keyDown(view.getByRole("slider"), { key: "Enter" });
  expect(submit).toHaveBeenCalledTimes(1);
});

it.each([
  {
    name: "selector",
    role: "textbox",
    option: "Search",
    popover: (
      <SelectorBase label="Open" modalLabel="Market">
        <input aria-label="Search" />
      </SelectorBase>
    ),
  },
  {
    name: "table filter",
    role: "textbox",
    option: "Search",
    popover: (
      <TableFilterBase label="Open">
        <input aria-label="Search" />
      </TableFilterBase>
    ),
  },
  {
    name: "date filter",
    role: "button",
    option: "30d",
    popover: <DateRangeSelect onChange={vi.fn()} renderHandle={() => "Open"} />,
  },
])("keeps Enter inside an open $name instead of submitting the page order TRD-387", ({ role, option, popover }) => {
  const submitOrder = vi.fn();
  const handleOption = vi.fn();
  function Page() {
    useKey("Enter", submitOrder);
    return popover;
  }
  const view = render(
    <I18nProvider i18n={i18n}>
      <Page />
    </I18nProvider>
  );

  fireEvent.click(view.getByText("Open"));
  const optionElement = view.getByRole(role, { name: option });
  optionElement.addEventListener("keydown", handleOption);
  expect(fireEvent.keyDown(optionElement, { key: "Enter" })).toBe(true);
  expect(handleOption).toHaveBeenCalledTimes(1);
  expect(submitOrder).not.toHaveBeenCalled();

  fireEvent.keyDown(document.body, { key: "Enter" });
  expect(submitOrder).toHaveBeenCalledTimes(1);
});
