import { ContractFunctionExecutionError, ContractFunctionRevertedError, HttpRequestError, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { getMultichainTokenId } from "config/multichain";
import { getIsRouteUnavailableError, getIsStargateRouteUnavailableError } from "domain/multichain/stargateErrors";

const quoteOftRevert = (data: Hex) =>
  new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: [], data, functionName: "quoteOFT" }), {
    abi: [],
    functionName: "quoteOFT",
  });

describe("getIsStargateRouteUnavailableError", () => {
  it("detects a route Stargate switched off from the quote revert TRD-168", () => {
    const cases: [unknown, boolean][] = [
      [quoteOftRevert("0x1dd77766"), true], // FeeLib_Paused(), seen on the Ethereum and BNB USDT pools
      [quoteOftRevert("0xdb22c33c"), true], // Stargate_Paused()
      [quoteOftRevert("0x8b6fecb7"), true], // Messaging_Unavailable(), seen on quoteSend from the Arbitrum USDT pool
      [quoteOftRevert("0x3442dd95"), false], // Stargate_InvalidAmount()
      [new Error("HTTP request failed"), false],
      [undefined, false],
    ];

    for (const [error, expected] of cases) {
      expect(getIsStargateRouteUnavailableError(error)).toBe(expected);
    }
  });
});

describe("getIsRouteUnavailableError", () => {
  it("treats any quote revert of a plain OFT as a closed route, but not a network failure TRD-192", () => {
    const usdt0 = getMultichainTokenId(1, "0xdAC17F958D2ee523a2206206994597C13D831ec7");
    const stargateUsdc = getMultichainTokenId(1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    const noPeer = quoteOftRevert("0xf6ff4fb7000000000000000000000000000000000000000000000000000000000000759e");
    const cases: [unknown, typeof usdt0, boolean][] = [
      [noPeer, usdt0, true], // NoPeer(30110), seen on the forked adapter after setPeer(30110, 0)
      [quoteOftRevert("0x2657b6c3"), usdt0, true], // LZ_NotImplemented(), the endpoint's blocked send library
      [new HttpRequestError({ url: "https://eth.drpc.org", status: 503 }), usdt0, false],
      [noPeer, stargateUsdc, false],
      [quoteOftRevert("0x1dd77766"), stargateUsdc, true],
    ];

    for (const [error, tokenId, expected] of cases) {
      expect(getIsRouteUnavailableError(error, tokenId)).toBe(expected);
    }
  });
});
