import { i18n } from "@lingui/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastContainer, toast } from "react-toastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { showOrderChangeRetryToast } from "../orderChangeRetryToast";

vi.mock("components/Errors/ErrorToastWithSupport", () => ({ ErrorToastWithSupport: () => null }));

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

it("shows a new Retry when a retry fails at once TRD-362", async () => {
  render(<ToastContainer />);
  const failAgain: () => void = vi.fn(() => showOrderChangeRetryToast({ isCancel: true, onRetry: failAgain }));
  act(() => showOrderChangeRetryToast({ isCancel: true, onRetry: failAgain }));

  act(() => fireEvent.click(screen.getByText("Retry request")));

  expect(failAgain).toHaveBeenCalledOnce();
  // the dismissed toast is still closing next to the new one
  expect(await screen.findAllByText("Retry request")).toHaveLength(2);
});

it("keeps a Retry for each of two failed requests TRD-362", async () => {
  render(<ToastContainer />);
  act(() => {
    showOrderChangeRetryToast({ isCancel: true, onRetry: vi.fn() });
    showOrderChangeRetryToast({ isCancel: false, onRetry: vi.fn() });
  });

  expect(await screen.findByText("Cancel request failed")).toBeTruthy();
  expect(await screen.findByText("Edit request failed")).toBeTruthy();
});
