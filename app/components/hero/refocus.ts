/*
 * A tab or window regaining focus fires `focus` again on the element that had
 * it. The film's focus handlers scroll the page to what took focus; that must
 * happen when the keyboard moves focus, not when the visitor comes back from
 * another tab. The element focused when the window lost focus is recorded here.
 */
let refocusTarget: Element | null = null;
let installed = false;

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  addEventListener('blur', () => {
    refocusTarget = document.activeElement;
  });
}

/** True for a keyboard-driven focus move, false for a window refocus or a click. */
export function isKeyboardFocus(target: EventTarget | null): boolean {
  install();
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el === refocusTarget) {
    refocusTarget = null;
    return false;
  }
  return el.matches(':focus-visible');
}

install();
