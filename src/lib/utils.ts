export function getPositiveOrNegativeClass(
  value?: bigint,
  zeroValue: "" | "text-red-text" | "text-green-text" = ""
): string {
  if (value === undefined) {
    return "";
  }
  return value === 0n ? zeroValue : value < 0n ? "text-red-text" : "text-green-text";
}
