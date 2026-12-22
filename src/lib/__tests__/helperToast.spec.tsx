import { act, cleanup, render, screen } from "@testing-library/react";
import { toast, ToastContainer } from "react-toastify";
import { afterEach, describe, expect, it } from "vitest";

import { helperToast, NOTICE_TOAST_CONTAINER_ID } from "lib/helperToast";

describe("helperToast.infoOrUpdate", () => {
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    cleanup();
  });

  it("TRD-418: shows a gas payment token notice next to the order status instead of closing it", async () => {
    // the app's containers: one toast in each
    render(
      <>
        <ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} limit={1} />
        <ToastContainer limit={1} />
      </>
    );

    act(() => {
      helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" });
    });
    expect(await screen.findByText("Order request sent")).toBeTruthy();

    act(() => {
      helperToast.infoOrUpdate("Gas payment token switched to WETH", "gas-payment-token-switched");
    });
    expect(await screen.findByText("Gas payment token switched to WETH")).toBeTruthy();
    expect(toast.isActive("order-status")).toBe(true);
  });
});
