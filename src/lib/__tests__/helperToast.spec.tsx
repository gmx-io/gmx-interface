import { act, cleanup, render, screen } from "@testing-library/react";
import { toast, ToastContainer } from "react-toastify";
import { afterEach, describe, expect, it } from "vitest";

import { TOAST_LIMIT } from "config/ui";
import { GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID } from "domain/synthetics/express/useSwitchGasPaymentTokenIfRequired";
import { helperToast } from "lib/helperToast";

describe("helperToast.infoOrUpdate", () => {
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    cleanup();
  });

  it("TRD-418: shows a gas payment token notice next to the order status instead of closing it", async () => {
    render(<ToastContainer limit={TOAST_LIMIT} />);

    act(() => {
      helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" });
    });
    expect(await screen.findByText("Order request sent")).toBeTruthy();

    act(() => {
      helperToast.infoOrUpdate("Gas payment token switched to WETH", GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID);
    });
    // a second notice updates the shown one
    act(() => {
      helperToast.infoOrUpdate("USDC is not approved for fees", GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID);
    });
    // a dismissed toast stays in the DOM here: its exit animation never ends
    expect(toast.isActive("order-status")).toBe(true);
    expect(toast.isActive(GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID)).toBe(true);
    expect(await screen.findByText("USDC is not approved for fees")).toBeTruthy();
  });
});
