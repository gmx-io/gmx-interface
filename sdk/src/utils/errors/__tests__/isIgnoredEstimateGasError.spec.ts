import { encodeErrorResult, parseAbi, zeroAddress } from "viem";
import { expect, it } from "vitest";

import { isIgnoredEstimateGasError } from "../isIgnoredEstimateGasError";

const allowance = encodeErrorResult({
  abi: parseAbi(["error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)"]),
  args: [zeroAddress, 0n, 1n],
});
const gmxInsufficientFunds = encodeErrorResult({
  abi: parseAbi(["error InsufficientFunds(address account)"]),
  args: [zeroAddress],
});

const requireError = encodeErrorResult({ abi: parseAbi(["error Error(string)"]), args: ["Market is closed"] });
const panic = encodeErrorResult({ abi: parseAbi(["error Panic(uint256)"]), args: [0x11n] });

it.each([
  ['data="0x356680b7"', true],
  ['data="0x13be252b"', true],
  ['data="0xc2139725"', true],
  [`data="${allowance}"`, true],
  ["ERC20: insufficient allowance", true],
  ["BaseToken: transfer amount exceeds allowance", true],
  ['data="0xdeadbeef"', false],
  [`data="${gmxInsufficientFunds}"`, false],
  [`data="${requireError}"`, false],
  [`data="${panic}"`, false],
] as const)("classifies the estimate revert from the ethers message: %s TRD-337", (reason, ignored) => {
  expect(isIgnoredEstimateGasError(new Error(`execution reverted (${reason})`))).toBe(ignored);
});
