import { CURSOR_MARKER, renderFakeCursor } from "@earendil-works/pi-tui";

const [fakeStart, fakeEnd] = renderFakeCursor("\0").split("\0");

export function hideCaret(line: string): string {
  return line.replaceAll(CURSOR_MARKER, "").replaceAll(fakeStart, "").replaceAll(fakeEnd, "");
}
