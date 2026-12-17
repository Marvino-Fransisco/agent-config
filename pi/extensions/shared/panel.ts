import type { Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type OverlayHandle, type TUI } from "@earendil-works/pi-tui";

type RawMouse = { button: number; x: number; y: number; release?: boolean };
const panelHandles = Symbol.for("agent-config/panel-outside-click");
type ClickHost = TUI & { handleMouseEvent?(raw: RawMouse): void; [panelHandles]?: Set<OverlayHandle> };

export function releaseFocusOnOutsideClick(tui: TUI, handle: OverlayHandle) {
  const host = tui as ClickHost;
  if (typeof host.handleMouseEvent !== "function") return () => {};
  let handles = host[panelHandles];
  if (!handles) {
    const registered = new Set<OverlayHandle>();
    handles = registered;
    host[panelHandles] = registered;
    const original = host.handleMouseEvent;
    host.handleMouseEvent = function (raw: RawMouse) {
      const press = !raw.release && (raw.button & (32 | 64)) === 0 && (raw.button & 3) === 0;
      if (press) {
        for (const panel of registered) {
          const bounds = panel.getBounds();
          const inside = bounds && raw.x >= bounds.col && raw.x < bounds.col + bounds.width && raw.y >= bounds.row && raw.y < bounds.row + bounds.height;
          if (!inside && panel.isFocused()) panel.unfocus();
        }
      }
      return original.call(this, raw);
    };
  }
  handles.add(handle);
  return () => { handles.delete(handle); };
}

export function createNotes(tui: TUI, theme: Theme, readText: (width: number) => string, reportError: (message: string) => void, title = "task", onOpen: () => void = () => {}) {
  let handle: OverlayHandle | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let text = "";
  let lastError = "";
  let offset = 0;
  let maxOffset = 0;
  let contentWidth = 0;
  let releaseOutside: (() => void) | undefined;

  function refresh(width = Math.max(1, Math.floor(tui.terminal.columns * 0.65) - 4)): void {
    try {
      const next = readText(width);
      contentWidth = width;
      lastError = "";
      if (next !== text) { text = next; tui.requestRender(); }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) reportError(`${title}: ${message}`);
      lastError = message;
    }
  }

  function close(): void {
    if (timer) clearInterval(timer);
    timer = undefined;
    releaseOutside?.();
    releaseOutside = undefined;
    handle?.hide();
    handle = undefined;
    offset = 0;
  }

  function open(): void {
    if (handle) { focus(); return; }
    onOpen();
    refresh();
    let wrapped: { text: string; width: number; lines: string[] } = { text: "", width: 0, lines: [] };
    let frame: { key: string; source: string[]; lines: string[] } | undefined;
    let icon = "▣";
    if (title === "context") icon = "☷";
    else if (title === "task") icon = "☑";
    const border = (value: string) => `\x1b[38;2;90;175;255m${value}\x1b[39m`;
    handle = tui.showOverlay({
      invalidate() { contentWidth = 0; frame = undefined; },
      render(width: number): string[] {
        const inner = Math.max(1, width - 2);
        const textWidth = Math.max(1, inner - 2);
        if (textWidth !== contentWidth) refresh(textWidth);
        const height = Math.max(1, Math.min(16, tui.terminal.rows - 8));
        if (wrapped.text !== text || wrapped.width !== textWidth) {
          wrapped = { text, width: textWidth, lines: text.split("\n").flatMap((line) => wrapTextWithAnsi(line, textWidth)) };
        }
        const lines = wrapped.lines;
        maxOffset = Math.max(0, lines.length - height);
        offset = Math.min(offset, maxOffset);
        const focused = handle?.isFocused() ?? false;
        const key = `${width}\0${height}\0${offset}\0${focused}`;
        if (frame?.key === key && frame.source === lines) return frame.lines;
        const heading = truncateToWidth(border(`\x1b[1m ${icon} [${title}] \x1b[22m`), inner);
        const row = (value: string) => border("┃") + " " + truncateToWidth(value, textWidth, "…", true) + " " + border("┃");
        frame = { key, source: lines, lines: [
          border("┏") + heading + border(`${"━".repeat(Math.max(0, inner - visibleWidth(heading)))}┓`),
          row(""),
          border(`┣${"━".repeat(inner)}┫`),
          ...lines.slice(offset, offset + height).map(row),
          border(`┣${"━".repeat(inner)}┫`),
          ...(maxOffset ? [row(border(`↕ ${offset + 1}–${Math.min(lines.length, offset + height)} / ${lines.length}`))] : []),
          row(theme.fg("dim", focused ? "↑↓ scroll · PgUp/PgDn · Esc close" : `/${title} to close`)),
          border(`┗${"━".repeat(inner)}┛`),
        ] };
        return frame.lines;
      },
      handleMouse(event) {
        if ((event.type === "press" || event.type === "click") && event.button === "left") {
          focus();
          return { handled: true, focus: true };
        }
        if (event.type === "wheel") {
          offset = Math.max(0, Math.min(maxOffset, offset + (event.wheelDelta ?? 0)));
          return { handled: true };
        }
      },
      handleInput(data: string) {
        if (matchesKey(data, "escape")) close();
        else if (matchesKey(data, "up") || data === "k") offset = Math.max(0, offset - 1);
        else if (matchesKey(data, "down") || data === "j") offset = Math.min(maxOffset, offset + 1);
        else if (matchesKey(data, "pageUp")) offset = Math.max(0, offset - 10);
        else if (matchesKey(data, "pageDown")) offset = Math.min(maxOffset, offset + 10);
        tui.requestRender();
      },
    }, {
      anchor: "top-right", width: "65%", minWidth: 36, margin: { top: 1, right: 1 },
      visible: (width, height) => width >= 80 && height >= 12, nonCapturing: true,
    });
    releaseOutside = releaseFocusOnOutsideClick(tui, handle);
    focus();
    timer = setInterval(() => refresh(contentWidth), 1000);
    timer.unref();
  }

  function canShow(): boolean { return tui.terminal.columns >= 80 && tui.terminal.rows >= 12; }
  function focus(): boolean {
    if (!handle || !canShow()) return false;
    handle.focus();
    tui.requestRender();
    return true;
  }
  function toggle(): void { if (handle) close(); else open(); }
  return { toggle, open, focus, close, canShow };
}
