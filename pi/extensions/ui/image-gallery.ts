import {
  allocateImageId, getCapabilities, getCellDimensions, renderImage, Spacer,
  type Component, type Image, type TuiMouseEvent, type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { DOT_WIDTH, withDot } from "./message-dots.ts";
import { createBitmap, decodePng, drawScaled, encodePng, fillRect, fitRect, strokeRect, type Bitmap, type Rect, type Rgba } from "./png.ts";

const THUMB_COLUMNS = 24;
const GAP = 2;
const INDENT = 1;
const MAX_CANVAS_WIDTH_PX = 1800;
const MAX_CANVAS_HEIGHT_PX = 1400;
export const BLUE: Rgba = [90, 175, 255, 255];
const GRAY: Rgba = [130, 130, 130, 255];
const BACKDROP: Rgba = [22, 22, 22, 255];
const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;

type Action = { type: "open" | "select"; index: number } | { type: "collapse" };
type Region = { x: number; y: number; width: number; height: number; action: Action };
type Frame = { lines: string[]; regions: Region[] };
type Tile = { bitmap: Bitmap; rect: Rect; border: Rgba; thickness: number; backdrop: boolean };

const decoded = new Map<string, Bitmap | null>();

function decodeCached(png: string) {
  if (decoded.has(png)) {
    const bitmap = decoded.get(png)!;
    decoded.delete(png);
    decoded.set(png, bitmap);
    return bitmap ?? undefined;
  }
  const bitmap = decodePng(png) ?? null;
  decoded.set(png, bitmap);
  if (decoded.size > 16) decoded.delete(decoded.keys().next().value!);
  return bitmap ?? undefined;
}

function field(image: Image, key: "base64Data" | "mimeType" | "pngData") {
  const value: unknown = Object.getOwnPropertyDescriptor(image, key)?.value;
  return typeof value === "string" ? value : undefined;
}

function pngOf(image: Image) {
  if (field(image, "mimeType") === "image/png") return field(image, "base64Data");
  if (!field(image, "pngData")) image.render(THUMB_COLUMNS + 2);
  return field(image, "pngData");
}

function rowsFor(bitmap: Bitmap, columns: number, min: number, max: number) {
  const cell = getCellDimensions();
  const ideal = Math.ceil((columns * cell.widthPx * bitmap.height) / bitmap.width / cell.heightPx);
  return Math.max(min, Math.min(max, ideal));
}

function drawCanvas(columns: number, rows: number, tiles: Tile[]) {
  const cell = getCellDimensions();
  const scale = Math.min(1, MAX_CANVAS_WIDTH_PX / (columns * cell.widthPx), MAX_CANVAS_HEIGHT_PX / (rows * cell.heightPx));
  const sx = cell.widthPx * scale, sy = cell.heightPx * scale;
  const canvas = createBitmap(Math.max(1, Math.round(columns * sx)), Math.max(1, Math.round(rows * sy)));
  for (const tile of tiles) {
    const box = { x: tile.rect.x * sx, y: tile.rect.y * sy, width: tile.rect.width * sx, height: tile.rect.height * sy };
    const thickness = Math.max(1, Math.round(tile.thickness * scale * 2));
    const inner = { x: box.x + thickness * 2, y: box.y + thickness * 2, width: box.width - thickness * 4, height: box.height - thickness * 4 };
    if (tile.backdrop) fillRect(canvas, box, BACKDROP);
    drawScaled(canvas, tile.bitmap, tile.backdrop ? fitRect(tile.bitmap, inner) : inner);
    strokeRect(canvas, box, thickness, tile.border);
  }
  return canvas;
}

function placeCanvas(columns: number, rows: number, tiles: Tile[]) {
  const canvas = drawCanvas(columns, rows, tiles);
  const placed = renderImage(encodePng(canvas), { widthPx: canvas.width, heightPx: canvas.height }, {
    maxWidthCells: columns, maxHeightCells: rows, imageId: allocateImageId(), moveCursor: false,
  });
  if (!placed) return;
  return [" ".repeat(INDENT) + placed.sequence, ...Array<string>(Math.max(0, placed.rows - 1)).fill("")];
}

export function renderThumbnail(bitmap: Bitmap, columns: number, maxRows: number, border: Rgba = GRAY) {
  const rows = rowsFor(bitmap, columns, 2, maxRows);
  return placeCanvas(columns, rows, [{ bitmap, rect: { x: 0, y: 0, width: columns, height: rows }, border, thickness: 1, backdrop: true }]);
}

export class ImageGallery implements Component {
  private images: Image[] = [];
  private sources: string[] = [];
  private expanded = false;
  private selected = 0;
  private frames = new Map<string, Frame>();
  private regions: Region[] = [];

  setImages(images: Image[]) {
    const sources = images.map((image) => field(image, "base64Data") ?? "");
    const changed = sources.length !== this.sources.length || sources.some((source, index) => source !== this.sources[index]);
    this.images = images;
    if (!changed) return;
    this.sources = sources;
    this.frames.clear();
    if (this.selected >= images.length) this.selected = 0;
    if (images.length === 0) this.expanded = false;
  }

  isExpanded() { return this.expanded; }
  getSelected() { return this.selected; }

  invalidate() {
    this.frames.clear();
    for (const image of this.images) image.invalidate();
  }

  render(width: number): string[] {
    const cell = getCellDimensions();
    const terminalRows = process.stdout.rows || 40;
    const key = `${width}|${this.expanded}|${this.selected}|${cell.widthPx}x${cell.heightPx}|${this.expanded ? terminalRows : 0}`;
    let frame = this.frames.get(key);
    if (!frame) {
      frame = this.compose(width, terminalRows) ?? this.fallback(width);
      this.frames.set(key, frame);
      if (this.frames.size > 6) this.frames.delete(this.frames.keys().next().value!);
    }
    this.regions = frame.regions;
    return frame.lines;
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.button !== "left" || (event.type !== "press" && event.type !== "click")) return;
    const region = this.regions.find((r) => event.x >= r.x && event.x < r.x + r.width && event.y >= r.y && event.y < r.y + r.height);
    if (!region) return;
    if (event.type === "click") this.apply(region.action);
    return { handled: true };
  }

  private apply(action: Action) {
    if (action.type === "collapse") this.expanded = false;
    else {
      this.expanded = true;
      this.selected = action.index;
    }
  }

  private fallback(width: number): Frame {
    const lines: string[] = [];
    this.images.forEach((image, index) => {
      if (index > 0) lines.push("");
      lines.push(...image.render(width));
    });
    return { lines, regions: [] };
  }

  private compose(width: number, terminalRows: number): Frame | undefined {
    const bitmaps: Bitmap[] = [];
    for (const image of this.images) {
      const png = pngOf(image);
      const bitmap = png ? decodeCached(png) : undefined;
      if (!bitmap) return;
      bitmaps.push(bitmap);
    }
    if (bitmaps.length === 0 || width - INDENT < 16) return;
    return this.expanded ? this.composeExpanded(bitmaps, width, terminalRows) : this.composeStrip(bitmaps, width);
  }

  private composeStrip(bitmaps: Bitmap[], width: number): Frame | undefined {
    const available = width - INDENT;
    const thumbColumns = Math.min(THUMB_COLUMNS, available);
    const perRow = Math.max(1, Math.floor((available + GAP) / (thumbColumns + GAP)));
    const lines: string[] = [];
    const regions: Region[] = [];
    for (let start = 0; start < bitmaps.length; start += perRow) {
      const group = bitmaps.slice(start, start + perRow);
      const rows = Math.max(...group.map((bitmap) => rowsFor(bitmap, thumbColumns, 3, 10)));
      const columns = group.length * thumbColumns + (group.length - 1) * GAP;
      const tiles = group.map((bitmap, offset): Tile => ({
        bitmap, rect: { x: offset * (thumbColumns + GAP), y: 0, width: thumbColumns, height: rows }, border: GRAY, thickness: 1, backdrop: true,
      }));
      const placed = placeCanvas(columns, rows, tiles);
      if (!placed) return;
      if (lines.length > 0) lines.push("");
      const top = lines.length;
      lines.push(...placed);
      tiles.forEach((tile, offset) => regions.push({ ...tile.rect, x: INDENT + tile.rect.x, y: top, action: { type: "open", index: start + offset } }));
    }
    return { lines, regions };
  }

  private composeExpanded(bitmaps: Bitmap[], width: number, terminalRows: number): Frame | undefined {
    const available = width - INDENT;
    let sideColumns = Math.max(10, Math.min(THUMB_COLUMNS, Math.floor(available * 0.18)));
    let mainColumns = available - sideColumns - GAP;
    if (mainColumns < 20) {
      sideColumns = 0;
      mainColumns = available;
    }
    const cell = getCellDimensions();
    const main = bitmaps[this.selected];
    const maxRows = Math.max(8, terminalRows - 8);
    const fitted = fitRect(main, { x: 0, y: 0, width: mainColumns * cell.widthPx, height: maxRows * cell.heightPx });
    const mainWidth = Math.max(4, Math.min(mainColumns, Math.round(fitted.width / cell.widthPx)));
    const mainRows = Math.max(2, Math.min(maxRows, Math.round(fitted.height / cell.heightPx)));
    const tiles: Tile[] = [{ bitmap: main, rect: { x: 0, y: 0, width: mainWidth, height: mainRows }, border: BLUE, thickness: 1, backdrop: false }];
    const regions: Region[] = [{ x: INDENT, y: 0, width: mainWidth, height: mainRows, action: { type: "collapse" } }];
    let sideRows = 0;
    if (sideColumns > 0) {
      const left = mainColumns + GAP;
      bitmaps.forEach((bitmap, index) => {
        if (index > 0) sideRows += 1;
        const rows = rowsFor(bitmap, sideColumns, 2, 8);
        const active = index === this.selected;
        tiles.push({ bitmap, rect: { x: left, y: sideRows, width: sideColumns, height: rows }, border: active ? BLUE : GRAY, thickness: active ? 2 : 1, backdrop: true });
        regions.push({ x: INDENT + left, y: sideRows, width: sideColumns, height: rows, action: { type: "select", index } });
        sideRows += rows;
      });
    }
    const columns = sideColumns > 0 ? mainColumns + GAP + sideColumns : mainWidth;
    const rows = Math.max(mainRows, sideRows);
    const placed = placeCanvas(columns, rows, tiles);
    if (!placed) return;
    const hint = `${this.selected + 1}/${bitmaps.length} · click a thumbnail to switch · click the image to collapse`;
    return { lines: [...placed, " ".repeat(INDENT) + dim(hint.slice(0, Math.max(0, available)))], regions };
  }
}

type Padded = Partial<Component> & { paddingY?: number };

export function flattenPadding(component: Padded | undefined, paddingY = 0) {
  if (!component || typeof component.paddingY !== "number" || component.paddingY === paddingY) return;
  component.paddingY = paddingY;
  component.invalidate?.();
}

type ToolInternals = Component & {
  children: Component[];
  imageComponents: Component[];
  imageSpacers: Component[];
  selfRenderHeight?: number;
  contentBox?: Padded & { setBgFn?(fn?: (text: string) => string): void; setPaddingX?(padding: number): void };
  contentText?: Padded & { paddingX?: number; setCustomBgFn?(fn?: (text: string) => string): void };
  isPartial?: boolean;
  expanded?: boolean;
  result?: { isError?: boolean };
  render(width: number): string[];
  addChild(component: Component): void;
  removeChild(component: Component): void;
  updateDisplay(): void;
  hasRendererDefinition?(): boolean;
  getRenderShell?(): string;
  handleMouse?(event: TuiMouseEvent): TuiMouseEventResult | undefined;
};
type GalleryState = { gallery: ImageGallery; spacer: Spacer; images: Component[]; spacers: Component[] };
type Patched = Pick<ToolInternals, "updateDisplay" | "handleMouse" | "render">;
type ToolPrototype = Patched & { [galleryMark]?: Patched };

const galleryMark = Symbol.for("agent-config/image-gallery");
const states = new WeakMap<object, GalleryState>();

export function galleryOf(component: Component) {
  return states.get(component)?.gallery;
}

export function installImageGallery(target: { prototype: object }) {
  const proto = target.prototype as ToolPrototype;
  const previous = proto[galleryMark];
  if (previous) Object.assign(proto, previous);
  const { updateDisplay, handleMouse, render } = proto;
  const patchedUpdate = function (this: ToolInternals) {
    const state = states.get(this);
    if (state) {
      this.removeChild(state.gallery);
      this.removeChild(state.spacer);
      this.imageComponents = state.images;
      this.imageSpacers = state.spacers;
    }
    const plain = !this.expanded;
    flattenPadding(this.contentBox, plain ? 0 : 1);
    flattenPadding(this.contentText, plain ? 0 : 1);
    updateDisplay.call(this);
    if (plain) {
      this.contentBox?.setBgFn?.(undefined);
      this.contentBox?.setPaddingX?.(0);
      this.contentText?.setCustomBgFn?.(undefined);
      if (this.contentText && this.contentText.paddingX !== 0) {
        this.contentText.paddingX = 0;
        this.contentText.invalidate?.();
      }
    }
    if (getCapabilities().images !== "kitty" || this.imageComponents.length === 0) {
      states.delete(this);
      return;
    }
    const next = state ?? { gallery: new ImageGallery(), spacer: new Spacer(1), images: [], spacers: [] };
    next.images = this.imageComponents;
    next.spacers = this.imageSpacers;
    for (const component of [...next.images, ...next.spacers]) this.removeChild(component);
    next.gallery.setImages(next.images as Image[]);
    this.addChild(next.spacer);
    this.addChild(next.gallery);
    this.imageComponents = [next.gallery];
    this.imageSpacers = [next.spacer];
    states.set(this, next);
  };
  const patchedRender = function (this: ToolInternals, width: number) {
    if (width <= DOT_WIDTH + 1) return render.call(this, width);
    const status = this.isPartial ? "pending" : this.result?.isError ? "error" : "success";
    return withDot(render.call(this, width - DOT_WIDTH), status);
  };
  const patchedMouse = function (this: ToolInternals, raw: TuiMouseEvent) {
    const event = { ...raw, x: raw.x - DOT_WIDTH, width: raw.width - DOT_WIDTH };
    if (event.x < 0) return undefined;
    const state = states.get(this);
    if (state && this.hasRendererDefinition?.() && this.getRenderShell?.() === "self") {
      const content = this.selfRenderHeight ?? 0;
      const start = (content > 0 ? content + 1 : 0) + 1;
      if (event.y >= start) return state.gallery.handleMouse({ ...event, y: event.y - start, height: Math.max(0, event.height - start) });
    }
    return handleMouse?.call(this, event);
  };
  proto.updateDisplay = patchedUpdate;
  proto.handleMouse = patchedMouse;
  proto.render = patchedRender;
  proto[galleryMark] = { updateDisplay, handleMouse, render };
  return () => {
    if (proto.updateDisplay !== patchedUpdate) return;
    proto.updateDisplay = updateDisplay;
    proto.handleMouse = handleMouse;
    proto.render = render;
    delete proto[galleryMark];
  };
}
