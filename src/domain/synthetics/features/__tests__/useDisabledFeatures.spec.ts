import { expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";

const chain = vi.hoisted(() => ({ disabledKey: undefined as string | undefined }));

vi.mock("lib/multicall", () => ({
  useMulticall: (_chainId: number, _name: string, params: any) => {
    const calls = Object.entries<any>(params.request.features.calls).map(([name, call]) => [
      name,
      { returnValues: [call.params[0] === chain.disabledKey] },
    ]);

    return { data: params.parseResponse({ data: { features: Object.fromEntries(calls) } }) };
  },
}));

import { getIsPoolWithdrawalSwapEnabled, useEnabledFeaturesRequest } from "../useDisabledFeatures";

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

// keccak256(abi.encode(keccak256(abi.encode("WITHDRAWAL_SWAP_FEATURE_DISABLED")), handler)) for the Arbitrum handlers
it.each`
  handler                   | disabledKey                                                             | gm       | glv
  ${"WithdrawalHandler"}    | ${"0x38006218cdad2192ad4a72bd1a2f7c9f7d16145add46797ba960b6dbf02c3405"} | ${false} | ${true}
  ${"GlvWithdrawalHandler"} | ${"0x535c3b007d4ccf7536a306691bd79509c5ba15d54275ca7a90e21a68e9f4749f"} | ${true}  | ${false}
  ${"neither handler"}      | ${undefined}                                                            | ${true}  | ${true}
`("reads the withdrawal swap switch set on $handler", ({ disabledKey, gm, glv }) => {
  chain.disabledKey = disabledKey;
  const { result } = renderHookProbe(useEnabledFeaturesRequest, ARBITRUM);

  expect(result.current.features).toMatchObject({ withdrawalSwapEnabled: gm, glvWithdrawalSwapEnabled: glv });
});
