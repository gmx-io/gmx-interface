export type WrappedAnswer = { kind: "number"; value: number } | { kind: "option"; id: string };

/**
 * slider: a number between min and max · range: ordered options, the neighbour of the answer is close · pick: any
 * other option is simply wrong
 */
export type WrappedGuessSpec =
  | { type: "slider"; min: number; max: number; answer: number }
  | { type: "range" | "pick"; optionIds: string[]; answerId: string };

export type WrappedGrade = "right" | "close" | "far" | "wrong";

// a slider guess within this share of its range is close; only the exact number is right
const CLOSE_SHARE_OF_RANGE = 0.12;

export function getWrappedGrade(spec: WrappedGuessSpec, answer: WrappedAnswer): WrappedGrade {
  if (spec.type === "slider") {
    if (answer.kind !== "number") return "wrong";
    const distance = Math.abs(answer.value - spec.answer) / Math.max(1, spec.max - spec.min);

    if (distance === 0) return "right";

    return distance <= CLOSE_SHARE_OF_RANGE ? "close" : "far";
  }

  if (answer.kind !== "option") return "wrong";
  if (answer.id === spec.answerId) return "right";
  if (spec.type === "pick") return "wrong";

  const distance = Math.abs(spec.optionIds.indexOf(answer.id) - spec.optionIds.indexOf(spec.answerId));

  return distance === 1 ? "close" : "far";
}

/** Whether the guess is above the answer: a higher number, or a later option of a range */
export function getIsWrappedGuessAbove(spec: WrappedGuessSpec, answer: WrappedAnswer) {
  if (spec.type === "slider") {
    return answer.kind === "number" && answer.value > spec.answer;
  }

  return answer.kind === "option" && spec.optionIds.indexOf(answer.id) > spec.optionIds.indexOf(spec.answerId);
}

/** A close guess counts as known in the guess score (product decision) */
export function getIsWrappedGuessKnown(grade: WrappedGrade) {
  return grade === "right" || grade === "close";
}
