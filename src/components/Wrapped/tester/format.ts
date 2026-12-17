// Wrapped prototype (design review only) helpers.

// k / m / b short forms with up to 2 decimals: 1,240,000 -> 1.24m, 48,200 -> 48.2k, 123,450,000 -> 123.45m
export function formatShort(value: number) {
  const abs = Math.abs(value);
  const units: [number, string][] = [
    [1e9, "b"],
    [1e6, "m"],
    [1e3, "k"],
  ];
  for (const [size, suffix] of units) {
    if (abs >= size) {
      return `${trimZeros((value / size).toFixed(2))}${suffix}`;
    }
  }
  return formatCount(value);
}

export function formatUsdShort(value: number) {
  return `$${formatShort(value)}`;
}

export function formatCount(value: number) {
  return Math.round(value).toLocaleString("en-US");
}

function trimZeros(text: string) {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export const HIDDEN_USD = "$••••";

// 2026-12-14 Figma (01: "about one a day"): small counts in words, rounded; bigger ones as numbers
const COUNT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export function countWord(value: number) {
  const rounded = Math.max(1, Math.round(value));
  return COUNT_WORDS[rounded] ?? formatCount(rounded);
}
