import { type KeyboardEvent as ReactKeyboardEvent, RefObject, useEffect } from "react";
import { useKey, useLatest } from "react-use";
import { tabbable } from "tabbable";

const OPEN_MODAL = "[data-modal-open]";
const OPEN_LIST = '[data-headlessui-state~="open"]';
const CONTROL_WITH_ENTER = 'button, a[href], [role="button"], select, textarea';
const PRIVY_DIALOG = "#privy-dialog";

export function hasOpenModal() {
  return Boolean(document.querySelector(`${OPEN_MODAL}, ${PRIVY_DIALOG}`));
}

function isComposingKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

function isEnterTaken(target: EventTarget | null) {
  const isOnControl = target instanceof Element && Boolean(target.closest(CONTROL_WITH_ENTER));
  return isOnControl || Boolean(document.querySelector(OPEN_LIST));
}

export function stopEnterPropagation(event: ReactKeyboardEvent) {
  if (event.key === "Enter") event.stopPropagation();
}

export function usePageEnter(onEnter: (() => void) | undefined) {
  useKey(
    "Enter",
    (event) => {
      if (event.defaultPrevented || event.repeat || isComposingKey(event)) return;
      if (!hasOpenModal() && !isEnterTaken(event.target)) onEnter?.();
    },
    {},
    [onEnter]
  );
}

function updateModalActivity() {
  const modals = Array.from(document.querySelectorAll<HTMLElement>(OPEN_MODAL));
  const top = modals.sort((a, b) => Number(getComputedStyle(a).zIndex) - Number(getComputedStyle(b).zIndex)).at(-1);

  for (const modal of modals) {
    modal.inert = modal !== top;
  }
}

export function useModalKeyboard({
  modalRef,
  isVisible,
  setIsVisible,
  onEnter,
}: {
  modalRef: RefObject<HTMLElement>;
  isVisible?: boolean;
  setIsVisible: (visible: boolean) => void;
  onEnter?: () => void;
}) {
  const actions = useLatest({ setIsVisible, onEnter });

  useEffect(() => {
    const modal = modalRef.current;
    if (!isVisible || !modal) return;

    modal.dataset.modalOpen = "";
    updateModalActivity();

    const focused = document.activeElement;
    if (!modal.inert && focused instanceof HTMLElement && focused !== document.body && !modal.contains(focused)) {
      focused.blur();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" && event.key !== "Escape" && event.key !== "Enter") return;
      if (event.defaultPrevented || isComposingKey(event) || modal.inert || document.querySelector(PRIVY_DIALOG))
        return;

      const target = event.target;
      const isUnfocused = !(target instanceof Element) || target === document.body;
      if (!isUnfocused && !modal.contains(target)) return;

      if (event.key === "Tab") {
        const elements = tabbable(modal);
        const first = elements[0];
        const last = elements.at(-1);
        if (isUnfocused || !first || target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      } else if (event.key === "Escape" && !event.repeat) {
        event.preventDefault();
        actions.current.setIsVisible(false);
      } else if (event.key === "Enter" && actions.current.onEnter) {
        if (isEnterTaken(target)) return;
        event.preventDefault();
        if (!event.repeat) actions.current.onEnter();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      delete modal.dataset.modalOpen;
      modal.inert = true;
      updateModalActivity();
    };
  }, [modalRef, isVisible, actions]);
}
