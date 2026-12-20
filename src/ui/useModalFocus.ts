"use client";

import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

let openModalCount = 0;
let bodyOverflowBeforeModal = "";
const FOCUS_RESTORE_TIMEOUT_MS = 30_000;

function lockBodyScroll() {
  if (openModalCount === 0) {
    bodyOverflowBeforeModal = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  openModalCount += 1;
}

function unlockBodyScroll() {
  openModalCount = Math.max(0, openModalCount - 1);
  if (openModalCount === 0) {
    document.body.style.overflow = bodyOverflowBeforeModal;
  }
}

function focusableElements(dialog: HTMLElement | null): HTMLElement[] {
  return Array.from(
    dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
  ).filter((element) => {
    const style = window.getComputedStyle(element);
    return !element.hidden
      && !element.closest("[hidden], [aria-hidden='true']")
      && style.display !== "none"
      && style.visibility !== "hidden";
  });
}

function restoreFocusWhenAvailable(element: HTMLElement | undefined) {
  if (!element) return;
  const target = element;

  let frame: number | undefined;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    window.clearTimeout(timeout);
    observer.disconnect();
  }

  function tryRestore() {
    frame = undefined;
    if (openModalCount > 0 || !target.isConnected) {
      stop();
      return;
    }

    const style = window.getComputedStyle(target);
    if (
      target.hidden
      || target.matches(":disabled, [aria-disabled='true']")
      || style.display === "none"
      || style.visibility === "hidden"
    ) {
      return;
    }

    target.focus();
    if (document.activeElement === target) stop();
  }

  const observer = new MutationObserver(tryRestore);
  observer.observe(target, {
    attributes: true,
    attributeFilter: ["aria-disabled", "disabled", "hidden", "style"],
  });
  const timeout = window.setTimeout(stop, FOCUS_RESTORE_TIMEOUT_MS);
  frame = requestAnimationFrame(tryRestore);
}

/** Keeps keyboard focus inside an open modal and restores it when the modal closes. */
export function useModalFocus(
  dialogRef: RefObject<HTMLElement | null>,
  onEscape?: () => void,
  restoreFocusRef?: RefObject<HTMLElement | null>,
) {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const previouslyFocused = restoreFocusRef?.current
      ?? (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined);
    lockBodyScroll();
    const frame = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      // A click, autofill, or Tab may already have moved focus into the dialog.
      if (dialog?.contains(document.activeElement)) return;
      const initialFocus = dialog?.querySelector<HTMLElement>(
        "[data-modal-initial-focus]",
      ) ?? focusableElements(dialog)[0];
      initialFocus?.focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && escapeRef.current) {
        event.preventDefault();
        escapeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      const focusable = focusableElements(dialog);
      if (!focusable.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!dialog?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      unlockBodyScroll();
      restoreFocusWhenAvailable(previouslyFocused);
    };
  }, [dialogRef, restoreFocusRef]);
}
