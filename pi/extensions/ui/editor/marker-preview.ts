import { readFile } from "node:fs/promises";
import { getCapabilities, type Component, type OverlayHandle, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";
import { BLUE, renderThumbnail } from "../image-gallery.ts";
import { decodePng } from "../png.ts";

const COLUMNS = 24;
const MAX_ROWS = 8;
const CACHE_LIMIT = 8;

type LayoutBox = { component?: unknown; rect?: { y: number; height: number }; children?: LayoutBox[] };
type LayoutHost = TUI & { currentLayout?: { root?: LayoutBox }; hasActiveSelection?(): boolean };

function containsEditor(box: LayoutBox, editor: Component): boolean {
  if (box.component === editor) return true;
  const children: unknown = typeof box.component === "object" && box.component !== null && "children" in box.component ? box.component.children : undefined;
  return Array.isArray(children) && children.includes(editor);
}

function rowsBelow(tui: TUI, editor: Component) {
  const root = (tui as LayoutHost).currentLayout?.root;
  const stack = root ? [root] : [];
  while (stack.length > 0) {
    const box = stack.pop()!;
    if (box.rect && containsEditor(box, editor)) return Math.max(0, tui.terminal.rows - box.rect.y - box.rect.height);
    stack.push(...(box.children ?? []));
  }
  return 1;
}

export function createMarkerPreview(tui: TUI, editor: Component) {
  const thumbnails = new Map<string, string[] | null>();
  const pending = new Set<string>();
  const selecting = () => (tui as LayoutHost).hasActiveSelection?.() === true;
  const options: OverlayOptions = { row: 0, col: 0, width: COLUMNS + 1, nonCapturing: true, visible: () => !selecting() };
  let handle: OverlayHandle | undefined;
  let shown: string | undefined;
  let editorRows = 0;
  let current: string[] = [];

  const component: Component = {
    render() {
      options.row = Math.max(0, tui.terminal.rows - rowsBelow(tui, editor) - editorRows - current.length);
      options.col = Math.max(0, tui.terminal.columns - COLUMNS - 2);
      return current;
    },
    invalidate() {},
  };

  function remember(path: string, lines: string[] | null) {
    thumbnails.set(path, lines);
    if (thumbnails.size > CACHE_LIMIT) thumbnails.delete(thumbnails.keys().next().value!);
  }

  function prepare(path: string) {
    if (thumbnails.has(path) || pending.has(path) || getCapabilities().images !== "kitty") return;
    pending.add(path);
    void readFile(path).then((bytes) => new Promise<void>((resolve) => setImmediate(() => {
      const bitmap = decodePng(bytes.toString("base64"));
      remember(path, bitmap ? renderThumbnail(bitmap, COLUMNS, MAX_ROWS, BLUE) ?? null : null);
      resolve();
    }))).catch(() => remember(path, null)).finally(() => {
      pending.delete(path);
      if (path === shown) tui.requestRender();
    });
  }

  function hide() {
    handle?.hide();
    handle = undefined;
    current = [];
  }

  return {
    prepare,
    update(path: string | undefined, rowsFromRule: number) {
      editorRows = rowsFromRule;
      shown = path;
      const lines = path ? thumbnails.get(path) : undefined;
      if (path && lines === undefined) prepare(path);
      if (!lines) {
        if (handle) hide();
        return;
      }
      current = lines;
      handle ??= tui.showOverlay(component, options);
    },
    dispose: hide,
  };
}

export type MarkerPreview = ReturnType<typeof createMarkerPreview>;
