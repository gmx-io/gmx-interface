import { expect, it } from "vitest";

import { getIsPoolWithdrawalSwapEnabled } from "../useDisabledFeatures";

it.each`
  scenario                     | isGlv    | isWithdrawalSwapEnabled | isGlvWithdrawalSwapEnabled | expected
  ${"GM sale, GLV swaps off"}  | ${false} | ${true}                 | ${false}                   | ${true}
  ${"GM sale, GM swaps off"}   | ${false} | ${false}                | ${true}                    | ${false}
  ${"GLV sale, both swaps on"} | ${true}  | ${true}                 | ${true}                    | ${true}
  ${"GLV sale, GM swaps off"}  | ${true}  | ${false}                | ${true}                    | ${false}
  ${"GLV sale, GLV swaps off"} | ${true}  | ${true}                 | ${false}                   | ${false}
`(
  "allows a sale with a swap only when its withdrawal swap switches are on: $scenario",
  ({ isGlv, isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled, expected }) => {
    const isEnabled = getIsPoolWithdrawalSwapEnabled({ isGlv, isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled });

    expect(isEnabled).toBe(expected);
  }
);
