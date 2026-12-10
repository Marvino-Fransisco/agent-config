import { isKeyRelease, isKeyRepeat, matchesKey, type Component, type TUI } from "@earendil-works/pi-tui";

type FocusHost = TUI & { getFocusedComponent?(): Component | null };

export function bindTutorFocus(
  tui: TUI,
  tutor: Component,
  visible: () => boolean,
  focusTutor: () => void,
  focusMain: (main: Component) => void,
) {
  const host = tui as FocusHost;
  const main = host.getFocusedComponent?.();
  if (!main) return () => {};
  return tui.addInputListener((data) => {
    if (!matchesKey(data, "shift+tab") || !visible()) return;
    const focused = host.getFocusedComponent?.();
    if (focused !== tutor && focused !== main) return;
    if (!isKeyRelease(data) && !isKeyRepeat(data)) {
      if (focused === tutor) focusMain(main);
      else focusTutor();
    }
    return { consume: true };
  });
}
