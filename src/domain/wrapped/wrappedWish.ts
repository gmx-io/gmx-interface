// Mixpanel cuts a string property at 255 (bytes or characters, its docs say both), so a wish goes in parts of bytes
export const MAX_WRAPPED_WISH_PART_BYTES = 255;

const encoder = new TextEncoder();

/** Splits the wish into parts of at most 255 UTF-8 bytes, never inside a code point */
export function splitWrappedWish(wish: string): string[] {
  const parts: string[] = [];
  let part = "";
  let partBytes = 0;

  for (const codePoint of wish) {
    const bytes = encoder.encode(codePoint).length;

    if (part && partBytes + bytes > MAX_WRAPPED_WISH_PART_BYTES) {
      parts.push(part);
      part = "";
      partBytes = 0;
    }

    part += codePoint;
    partBytes += bytes;
  }

  if (part) {
    parts.push(part);
  }

  return parts;
}

/** The wish properties of the event: the first part as `wish`, the next ones as `wish_2`, `wish_3`… */
export function getWrappedWishEventProps(wish: string) {
  const parts = splitWrappedWish(wish);
  const props: { wish: string; wishParts: number } & Record<`wish_${number}`, string> = {
    wish: parts[0] ?? "",
    wishParts: parts.length,
  };

  parts.slice(1).forEach((part, i) => {
    props[`wish_${i + 2}`] = part;
  });

  return props;
}
