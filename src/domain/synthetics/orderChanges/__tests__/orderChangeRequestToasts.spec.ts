import { toast } from "react-toastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dismissOrderChangeRequestToast, getOrderChangeRequestToastOptions } from "../orderChangeRequestToasts";

vi.mock("react-toastify", () => ({ toast: { dismiss: vi.fn() } }));

const ORDER_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
const TOAST_ID = `order-change-request-${ORDER_KEY}`;

describe("order change request toast", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("closes itself when it opens from the queue after its request was confirmed", () => {
    const { toastId, onOpen } = getOrderChangeRequestToastOptions(ORDER_KEY);
    dismissOrderChangeRequestToast(ORDER_KEY);
    vi.mocked(toast.dismiss).mockClear();

    onOpen();

    expect(toastId).toBe(TOAST_ID);
    expect(toast.dismiss).toHaveBeenCalledWith(TOAST_ID);
  });

  it("stays open for a new request of an order whose earlier request was confirmed", () => {
    dismissOrderChangeRequestToast(ORDER_KEY);
    const { onOpen } = getOrderChangeRequestToastOptions(ORDER_KEY);
    vi.mocked(toast.dismiss).mockClear();

    onOpen();

    expect(toast.dismiss).not.toHaveBeenCalled();
  });
});
