import { describe, expect, it } from "vitest";

import {
  getIsWrappedGuessAbove,
  getIsWrappedGuessKnown,
  getWrappedGrade,
  type WrappedGuessSpec,
} from "../wrappedGuesses";

const days: WrappedGuessSpec = { type: "slider", min: 1, max: 101, answer: 50 };
const range: WrappedGuessSpec = { type: "range", optionIds: ["a", "b", "c", "d"], answerId: "b" };
const pick: WrappedGuessSpec = { type: "pick", optionIds: ["a", "b", "c"], answerId: "b" };

const number = (value: number) => ({ kind: "number", value }) as const;
const option = (id: string) => ({ kind: "option", id }) as const;

describe("getWrappedGrade", () => {
  it.each([
    [50, "right"],
    [62, "close"],
    [38, "close"],
    [63, "far"],
    [1, "far"],
  ] as const)("slider guess %s for 50 of 1..101 is %s", (value, expected) => {
    expect(getWrappedGrade(days, number(value))).toBe(expected);
  });

  it.each([
    ["b", "right"],
    ["a", "close"],
    ["c", "close"],
    ["d", "far"],
  ] as const)("range guess %s for b is %s", (id, expected) => {
    expect(getWrappedGrade(range, option(id))).toBe(expected);
  });

  it("grades any other pick as wrong, even the next option", () => {
    expect(getWrappedGrade(pick, option("b"))).toBe("right");
    expect(getWrappedGrade(pick, option("a"))).toBe("wrong");
    expect(getWrappedGrade(pick, option("c"))).toBe("wrong");
  });
});

describe("getIsWrappedGuessAbove", () => {
  it("compares the number or the option's place in a range", () => {
    expect(getIsWrappedGuessAbove(days, number(51))).toBe(true);
    expect(getIsWrappedGuessAbove(days, number(49))).toBe(false);
    expect(getIsWrappedGuessAbove(range, option("c"))).toBe(true);
    expect(getIsWrappedGuessAbove(range, option("a"))).toBe(false);
  });
});

describe("getIsWrappedGuessKnown", () => {
  it("counts right and close guesses as known", () => {
    expect(["right", "close", "far", "wrong"].map((grade) => getIsWrappedGuessKnown(grade as never))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});
