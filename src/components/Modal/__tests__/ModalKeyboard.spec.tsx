import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import Modal from "../Modal";
import ModalWithPortal from "../ModalWithPortal";

afterEach(cleanup);

it("keeps Enter and Escape on the active dialog until it closes TRD-387", () => {
  const submit = vi.fn();
  const close = vi.fn();
  const closeSelector = vi.fn();
  const dialogs = (covered: boolean) => (
    <Modal isVisible setIsVisible={close} onEnter={submit}>
      <input aria-label="Amount" />
      <ModalWithPortal isVisible={covered} setIsVisible={closeSelector}>
        <input aria-label="Search" />
      </ModalWithPortal>
    </Modal>
  );
  const view = render(dialogs(true));
  const amount = view.getByLabelText("Amount");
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
});
