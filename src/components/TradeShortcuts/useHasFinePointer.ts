import { useMedia } from "react-use";

// Key hints show only when a mouse or trackpad is there: a touch-only tablet held sideways gets the desktop
// layout, but nobody there can press the keys the hints show.
export function useHasFinePointer() {
  return useMedia("(any-pointer: fine)", true);
}
