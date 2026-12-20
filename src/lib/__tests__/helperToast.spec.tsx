import { act, cleanup, render, screen } from "@testing-library/react";
import { toast, ToastContainer } from "react-toastify";
import { afterEach, describe, expect, it } from "vitest";

import { helperToast } from "lib/helperToast";

describe("helperToast.infoOrUpdate", () => {
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    cleanup();
  });

  it("TRD-418: shows a gas payment token notice next to the order status instead of closing it", async () => {
    render(<ToastContainer limit={2} />);

    act(() => {
      helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" });
    });
    expect(await screen.findByText("Order request sent")).toBeTruthy();

    act(() => {
      helperToast.infoOrUpdate("Gas payment token switched to WETH", "gas-payment-token-switched");
    });
    // a dismissed toast stays in jsdom: its exit animation never ends
    expect(toast.isActive("order-status")).toBe(true);
    expect(toast.isActive("gas-payment-token-switched")).toBe(true);
  });
});
