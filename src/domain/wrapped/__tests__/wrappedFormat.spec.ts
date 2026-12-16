import { describe, expect, it } from "vitest";

import { formatWrappedBps, formatWrappedUsd, getWrappedLongShortPercents } from "../wrappedFormat";

const usd = (dollars: number) => BigInt(Math.round(dollars * 100)) * 10n ** 28n;

describe("formatWrappedBps", () => {
  it.each([
    [5806, "round", "58%"],
    [80, "round", "0.8%"],
    [9950, "floor", "99%"],
    [4, "ceil", "0.1%"],
    [149, "ceil", "2%"],
    [3, "round", "0.1%"],
    [9960, "round", "99%"],
    [10000, "round", "100%"],
  ] as const)("%s bps with %s reads %s", (bps, rounding, expected) => {
    expect(formatWrappedBps(bps, rounding)).toBe(expected);
  });
});

describe("formatWrappedUsd", () => {
  it.each([
    [usd(640), false, "$640"],
    [usd(4210.4), false, "$4,210"],
    [usd(24_500), false, "$24.5k"],
    [usd(1_240_000), false, "$1.24m"],
    [usd(4_200_000), false, "$4.2m"],
    [usd(96_000_000_000), false, "$96b"],
    [usd(30_000), false, "$30k"],
    [usd(9_999.49), false, "$9,999"],
    [usd(9_999.5), false, "$10k"],
    [usd(640), true, "+$640"],
    [-usd(640), true, "-$640"],
  ])("%s reads %s", (value, isSigned, expected) => {
    expect(formatWrappedUsd(value, { isSigned })).toBe(expected);
  });
});

describe("getWrappedLongShortPercents", () => {
  it.each([
    [6850, 69, 31],
    [9950, 99, 1],
    [30, 1, 99],
    [10000, 100, 0],
  ])("%s bps long reads %s%% long and %s%% short", (longShareBps, long, short) => {
    expect(getWrappedLongShortPercents(longShareBps)).toEqual({ long, short });
  });
});
