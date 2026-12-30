import { RefObject, useEffect, useState } from "react";
import { useKey } from "react-use";

import { isPositionShortcut } from "lib/keyboardShortcuts";
import { useCursorInside } from "lib/useCursorInside";

import { hasOpenList, hasOpenModal } from "components/Modal/useModalKeyboard";

const PICK_KEYS = ["Enter", " "];

function isKeyboardPick(event: KeyboardEvent) {
  return PICK_KEYS.includes(event.key) ? hasOpenList() || hasOpenModal() : isPositionShortcut(event);
}

export function useCursorInsideTradebox(formRef: RefObject<HTMLFormElement>) {
  const isCursorInside = useCursorInside(formRef);
  const [isCursorIgnored, setIsCursorIgnored] = useState(false);

  useKey(isKeyboardPick, () => setIsCursorIgnored(true), { options: true });

  useEffect(
    function stopIgnoringWhenFormIsUsed() {
      const form = formRef.current;
      if (!form) return;

      let cursorPoint = "";
      let lastKey = "";

      const stopIgnoring = () => setIsCursorIgnored(false);
      const handleMouseMove = ({ clientX, clientY, target }: MouseEvent) => {
        const point = `${clientX},${clientY}`;
        const isMoved = point !== cursorPoint;
        cursorPoint = point;

        if (isMoved && form.contains(target as Node)) stopIgnoring();
      };
      const handleKeyDown = ({ key }: KeyboardEvent) => {
        lastKey = key;
      };
      const handleFocusIn = () => {
        if (lastKey === "Tab") stopIgnoring();
      };

      window.addEventListener("mousemove", handleMouseMove, true);
      window.addEventListener("keydown", handleKeyDown, true);
      form.addEventListener("mousedown", stopIgnoring);
      form.addEventListener("focusin", handleFocusIn);

      return () => {
        window.removeEventListener("mousemove", handleMouseMove, true);
        window.removeEventListener("keydown", handleKeyDown, true);
        form.removeEventListener("mousedown", stopIgnoring);
        form.removeEventListener("focusin", handleFocusIn);
      };
    },
    [formRef]
  );

  return isCursorInside && !isCursorIgnored;
}
