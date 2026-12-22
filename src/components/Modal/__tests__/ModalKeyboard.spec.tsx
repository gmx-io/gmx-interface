import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { KeyboardEvent, PropsWithChildren } from "react";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";

import { SelectorBase, useSelectorClose } from "components/SelectorBase/SelectorBase";

import Modal from "../Modal";
import ModalWithPortal from "../ModalWithPortal";
import { usePageEnter } from "../useModalKeyboard";

i18n.load("en", {});
i18n.activate("en");

afterEach(cleanup);

type FormProps = PropsWithChildren<{ onEnter?: () => void }>;

function DialogForm({ onEnter, children }: FormProps) {
  return (
    <Modal isVisible setIsVisible={vi.fn()} onEnter={onEnter}>
      {children}
    </Modal>
  );
}

function PageForm({ onEnter, children }: FormProps) {
  usePageEnter(onEnter);
  return <>{children}</>;
}

function ListSearch() {
  const close = useSelectorClose();
  return <input aria-label="Search" onKeyDown={() => flushSync(close)} />;
}

const preventDefault = (event: KeyboardEvent) => event.preventDefault();

const FORMS = [
  { host: "dialog", Form: DialogForm },
  { host: "page", Form: PageForm },
];

it("keeps Enter and Escape on the active dialog until it closes TRD-387", () => {
  const submitPage = vi.fn();
  const submit = vi.fn();
  const close = vi.fn();
  const closeSelector = vi.fn();
  const dialogs = (covered: boolean) => (
    <PageForm onEnter={submit}>
      <Modal isVisible setIsVisible={close} onEnter={submit}>
        <input aria-label="Amount" />
        {covered && (
          <ModalWithPortal isVisible setIsVisible={closeSelector}>
            <input aria-label="Search" />
          </ModalWithPortal>
        )}
      </Modal>
    </PageForm>
  );
  const view = render(dialogs(false));
  const amount = view.getByLabelText("Amount");

  view.rerender(dialogs(true));
  fireEvent.keyDown(document.body, { key: "Enter" });
  fireEvent.keyDown(view.getByLabelText("Search"), { key: "Escape", keyCode: 27 });
  expect(closeSelector).toHaveBeenCalledWith(false);
  expect(close).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(amount.closest("[inert]")).not.toBeNull();

  view.rerender(dialogs(false));
  expect(amount.closest("[inert]")).toBeNull();
  fireEvent.keyDown(amount, { key: "Enter" });
  fireEvent.keyDown(document, { key: "Enter" });
  expect(submit).toHaveBeenCalledTimes(2);

  view.rerender(<PageForm onEnter={submitPage} />);
  fireEvent.keyDown(document.body, { key: "Enter" });
  expect(submitPage).toHaveBeenCalledTimes(1);
});

it.each(FORMS)("submits the $host by Enter unless a control, IME or an open list takes it TRD-387", ({ Form }) => {
  const submit = vi.fn();
  const view = render(
    <I18nProvider i18n={i18n}>
      <Form onEnter={submit}>
        <input aria-label="Amount" />
        <input aria-label="Tag" onKeyDown={preventDefault} />
        <div role="slider" tabIndex={0} aria-valuenow={50} />
        <button type="button">Short</button>
        <SelectorBase label="USD" modalLabel="Size">
          <ListSearch />
        </SelectorBase>
      </Form>
    </I18nProvider>
  );
  const amount = view.getByLabelText("Amount");

  fireEvent.keyDown(amount, { key: "Enter", isComposing: true });
  fireEvent.keyDown(amount, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(amount, { key: "Enter", repeat: true });
  fireEvent.keyDown(view.getByLabelText("Tag"), { key: "Enter" });
  expect(fireEvent.keyDown(view.getByText("Short"), { key: "Enter" })).toBe(true);
  fireEvent.click(view.getByText("USD"));
  fireEvent.keyDown(amount, { key: "Enter" });
  fireEvent.keyDown(view.getByLabelText("Search"), { key: "Enter" });
  expect(view.queryByLabelText("Search")).toBeNull();
  expect(submit).not.toHaveBeenCalled();

  expect(fireEvent.keyDown(amount, { key: "Enter" })).toBe(false);
  fireEvent.keyDown(view.getByRole("slider"), { key: "Enter" });
  expect(submit).toHaveBeenCalledTimes(2);
});

it.each(FORMS)("keeps a native form in the $host from submitting while a list is open TRD-387", ({ Form }) => {
  const view = render(
    <I18nProvider i18n={i18n}>
      <Form>
        <input aria-label="Amount" />
        <button type="button">Max</button>
        <SelectorBase label="USD" modalLabel="Size">
          <ListSearch />
        </SelectorBase>
      </Form>
    </I18nProvider>
  );
  const canSubmit = (element: HTMLElement, repeat = false) => fireEvent.keyDown(element, { key: "Enter", repeat });

  expect(canSubmit(view.getByLabelText("Amount"))).toBe(true);
  fireEvent.click(view.getByText("USD"));
  expect(canSubmit(view.getByLabelText("Amount"))).toBe(false);
  expect(canSubmit(view.getByLabelText("Amount"), true)).toBe(false);
  expect(canSubmit(view.getByText("Max"))).toBe(true);
});
