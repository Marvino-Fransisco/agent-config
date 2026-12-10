import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  allocateImageId, deleteKittyImage, encodeKitty, getCellDimensions, getImageDimensions,
  matchesKey, truncateToWidth, visibleWidth, type Component, type Container, type TUI, type TuiMouseEvent,
} from "@earendil-works/pi-tui";

const kittyStart = "\x1b_G";
const kittyEnd = "\x1b\\";

type PreviewHost = TUI & { getScreenLines(): string[] };
type MouseHost = PreviewHost & { dispatchMouseToLayout(event: TuiMouseEvent): ReturnType<Container["handleMouse"]> };
type PreviewImage = { data: string; width: number; height: number };

function imageOnLine(line: string, row: number, point?: { x: number; y: number }): PreviewImage | undefined {
  const start = line.indexOf(kittyStart);
  if (start < 0) return;
  const headerEnd = line.indexOf(";", start + kittyStart.length);
  if (headerEnd < 0) return;
  const fields = line.slice(start + kittyStart.length, headerEnd).split(",");
  const readField = (key: string) => fields.find((field) => field.startsWith(`${key}=`))?.slice(2);
  if (readField("a") !== "T" || readField("f") !== "100") return;
  if (point) {
    const x = visibleWidth(line.slice(0, start));
    const columns = Number(readField("c"));
    const rows = Number(readField("r"));
    if (!(point.x >= x && point.x < x + columns && point.y >= row && point.y < row + rows)) return;
  }

  const chunks = [];
  let from = headerEnd + 1;
  let more = fields.includes("m=1");
  while (true) {
    const end = line.indexOf(kittyEnd, from);
    if (end < 0) return;
    chunks.push(line.slice(from, end));
    if (!more) break;
    const next = end + kittyEnd.length;
    if (!line.startsWith(kittyStart, next)) return;
    const controls = line.slice(next + kittyStart.length, next + kittyStart.length + 4);
    if (controls !== "m=0;" && controls !== "m=1;") return;
    more = controls === "m=1;";
    from = next + kittyStart.length + controls.length;
  }
  const dims = getImageDimensions(chunks[0].slice(0, 32), "image/png");
  if (!dims?.widthPx || !dims.heightPx) return;
  return { data: chunks.join(""), width: dims.widthPx, height: dims.heightPx };
}

function findImage(host: PreviewHost, point?: { x: number; y: number }) {
  const lines = host.getScreenLines();
  for (let row = Math.min(lines.length - 1, point?.y ?? Infinity); row >= 0; row--) {
    const image = imageOnLine(lines[row], row, point);
    if (image) return image;
  }
}

export function createImagePreview(tui: TUI, theme: Theme, image: PreviewImage, close: () => void) {
  const id = allocateImageId();
  let cached: { width: number; height: number; lines: string[] } | undefined;
  let drawn = false;
  return {
    render(width: number) {
      const height = tui.terminal.rows;
      if (cached?.width === width && cached.height === height) return cached.lines;
      if (width < 6 || height < 6) return [truncateToWidth("Esc to close", width)];
      const inner = width - 2;
      const { widthPx, heightPx } = getCellDimensions();
      const scale = Math.min((inner - 2) * widthPx / image.width, (height - 5) * heightPx / image.height);
      const columns = Math.max(1, Math.floor(image.width * scale / widthPx));
      const rows = Math.max(1, Math.floor(image.height * scale / heightPx));
      const left = Math.floor((inner - columns) / 2);
      const rule = (text: string) => theme.fg("accent", text);
      const frame = (middle: string) => `${rule("│")}${theme.bg("toolSuccessBg", middle)}${rule("│")}`;
      const title = truncateToWidth(` Image · ${image.width}×${image.height} `, inner);
      const lines = [rule(`╭${title}${"─".repeat(inner - visibleWidth(title))}╮`)];
      const graphic = encodeKitty(image.data, { columns, rows, imageId: id, moveCursor: false });
      for (let row = 0; row < rows; row++) {
        lines.push(frame(`${" ".repeat(left)}${row === 0 ? graphic : ""}${" ".repeat(inner - left)}`));
      }
      lines.push(frame(truncateToWidth(" Esc / click to close", inner, "", true)), rule(`╰${"─".repeat(inner)}╯`));
      cached = { width, height, lines };
      drawn = true;
      return lines;
    },
    handleInput(data: string) {
      if (matchesKey(data, "escape") || matchesKey(data, "enter")) close();
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left") return;
      close();
      return { handled: true };
    },
    invalidate() { cached = undefined; },
    dispose() { if (drawn) tui.terminal.write(deleteKittyImage(id)); },
  };
}

export function installImagePreview(tui: TUI, ctx: ExtensionContext) {
  const host = tui as MouseHost;
  if (typeof host.getScreenLines !== "function" || typeof host.dispatchMouseToLayout !== "function") return;
  const dispatch = host.dispatchMouseToLayout;
  const ownDispatch = Object.getOwnPropertyDescriptor(host, "dispatchMouseToLayout");
  let active = true;
  let opening = false;
  let close: (() => void) | undefined;
  async function open(image: PreviewImage) {
    if (!active || opening) return;
    opening = true;
    try {
      await ctx.ui.custom<void>((ui, theme, _kb, done) => {
        close = () => done(undefined);
        return createImagePreview(ui, theme, image, close);
      }, { overlay: true, overlayOptions: { anchor: "center", width: "94%", margin: 1 } });
    } finally {
      opening = false;
      close = undefined;
    }
  }

  const patched: MouseHost["dispatchMouseToLayout"] = (event) => {
    if (!opening && event.type === "press" && event.button === "left" && !event.shift && !event.alt && !event.ctrl) {
      const image = findImage(host, { x: event.screenX, y: event.screenY });
      if (image) {
        const component: Component = {
          render: () => [], invalidate() {},
          handleMouse(click) {
            if (click.type !== "click") return;
            queueMicrotask(() => { void open(image).catch(() => ctx.ui.notify("Could not open image preview", "error")); });
            return { handled: true };
          },
        };
        return {
          handled: true, render: false,
          target: { component, originX: 0, originY: 0, width: event.width, height: event.height },
        };
      }
    }
    return dispatch.call(host, event);
  };
  host.dispatchMouseToLayout = patched;
  return {
    async openVisible() {
      const image = findImage(host);
      if (image) await open(image);
      else ctx.ui.notify("No inline image visible", "info");
    },
    dispose() {
      active = false;
      close?.();
      if (host.dispatchMouseToLayout !== patched) return;
      if (ownDispatch) Object.defineProperty(host, "dispatchMouseToLayout", ownDispatch);
      else Reflect.deleteProperty(host, "dispatchMouseToLayout");
    },
  };
}
