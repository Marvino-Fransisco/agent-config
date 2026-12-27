import type { ImageContent } from "@earendil-works/pi-ai";
import { getCapabilities, Spacer, type Component, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { ImageGallery } from "../image-gallery.ts";
import { DOT_WIDTH, withDot } from "../message-dots.ts";

function field(image: Component, key: "base64Data" | "mimeType" | "pngData") {
  const value: unknown = Object.getOwnPropertyDescriptor(image, key)?.value;
  return typeof value === "string" ? value : undefined;
}

function pngOf(image: Component, source?: ImageContent) {
  if (source?.mimeType === "image/png") return source.data;
  if (field(image, "mimeType") === "image/png") return field(image, "base64Data");
  if (!field(image, "pngData")) image.render(26);
  return field(image, "pngData");
}

export function gallerySource(component: Component, block?: ImageContent) {
  return { component, data: block?.data ?? field(component, "base64Data"), png: () => pngOf(component, block) };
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
  contentText?: Padded & { setPaddingX?(padding: number): void; setCustomBgFn?(fn?: (text: string) => string): void };
  isPartial?: boolean;
  expanded?: boolean;
  result?: { isError?: boolean; content?: { type: string }[] };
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
  if (typeof updateDisplay !== "function" || typeof render !== "function") return () => {};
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
      this.contentText?.setPaddingX?.(0);
    }
    if (getCapabilities().images !== "kitty" || !Array.isArray(this.imageComponents) || !Array.isArray(this.imageSpacers) || this.imageComponents.length === 0 || typeof this.addChild !== "function" || typeof this.removeChild !== "function") {
      states.delete(this);
      return;
    }
    const next = state ?? { gallery: new ImageGallery(), spacer: new Spacer(1), images: [], spacers: [] };
    next.images = this.imageComponents;
    next.spacers = this.imageSpacers;
    for (const component of [...next.images, ...next.spacers]) this.removeChild(component);
    const content = this.result?.content;
    const blocks = Array.isArray(content) ? content.filter((item): item is ImageContent => item.type === "image") : [];
    next.gallery.setImages(next.images.map((component, index) =>
      gallerySource(component, blocks.length === next.images.length ? blocks[index] : undefined)));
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
