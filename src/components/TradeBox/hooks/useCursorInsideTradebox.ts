import { RefObject, useEffect, useState } from "react";
import { useKey } from "react-use";

import { useCursorInside } from "lib/useCursorInside";

import { hasOpenList } from "components/Modal/useModalKeyboard";

const FORM_USE_EVENTS = ["mousemove", "mousedown", "focusin"];

export function useCursorInsideTradebox(formRef: RefObject<HTMLFormElement>) {
  const isCursorInside = useCursorInside(formRef);
  const [isCursorIgnored, setIsCursorIgnored] = useState(false);

  useKey(
    "Enter",
    function ignoreCursorAfterListPick() {
      if (hasOpenList()) setIsCursorIgnored(true);
    },
    { options: true }
  );

  useEffect(
    function stopIgnoringWhenFormIsUsed() {
      const form = formRef.current;
      if (!isCursorIgnored || !form) return;

      const stopIgnoring = () => setIsCursorIgnored(false);

      FORM_USE_EVENTS.forEach((name) => form.addEventListener(name, stopIgnoring));

      return () => FORM_USE_EVENTS.forEach((name) => form.removeEventListener(name, stopIgnoring));
    },
    [formRef, isCursorIgnored]
  );

  return isCursorInside && !isCursorIgnored;
}
