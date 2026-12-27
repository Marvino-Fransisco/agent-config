import { getCapabilities, Image, type Component, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { flattenPadding, gallerySource } from "./compat/image-gallery.ts";
import { ImageGallery } from "./image-gallery.ts";
import { withChevron } from "./message-dots.ts";
import { rememberPrompt } from "./sticky-prompt.ts";

type ImageBlock = { type: "image"; data: string; mimeType: string };
type UserMessage = { role?: string; content?: unknown };
type ChatHost = { chatContainer?: { children?: Component[] } };
type HostPrototype = { addMessageToChat(this: ChatHost, message: UserMessage, options?: unknown): void };
type MessageComponent = Component;
type MessagePrototype = {
  render(this: MessageComponent, width: number): string[];
  handleMouse?(this: MessageComponent, event: TuiMouseEvent): TuiMouseEventResult | undefined;
};
type Attached = { gallery: ImageGallery; textHeight: number };
type MessageClass = { prototype: object };
type Installed = { host: HostPrototype; message: MessagePrototype; addMessageToChat: HostPrototype["addMessageToChat"]; render: MessagePrototype["render"]; handleMouse: MessagePrototype["handleMouse"] };

const installedMark = Symbol.for("agent-config/user-message-images");

const attached = new WeakMap<Component, Attached>();
const plain = { fallbackColor: (text: string) => text };

function isImageBlock(block: unknown): block is ImageBlock {
  if (typeof block !== "object" || block === null) return false;
  const candidate: Partial<ImageBlock> = block;
  return candidate.type === "image" && typeof candidate.data === "string" && typeof candidate.mimeType === "string";
}

function imageBlocks(message: UserMessage): ImageBlock[] {
  if (message.role !== "user" || !Array.isArray(message.content)) return [];
  return message.content.filter(isImageBlock);
}

export function userGalleryOf(component: Component) {
  return attached.get(component)?.gallery;
}

export function installUserMessageImages(host: { prototype: object }, message: MessageClass) {
  const hostProto = host.prototype as HostPrototype & { [installedMark]?: Installed };
  const messageProto = message.prototype as MessagePrototype;
  const previous = hostProto[installedMark];
  if (previous) {
    previous.host.addMessageToChat = previous.addMessageToChat;
    previous.message.render = previous.render;
    previous.message.handleMouse = previous.handleMouse;
  }
  const { addMessageToChat } = hostProto;
  const { render, handleMouse } = messageProto;
  if (typeof addMessageToChat !== "function" || typeof render !== "function") return () => {};
  const isMessage = (component: Component | undefined): component is Component =>
    component !== undefined && Object.getPrototypeOf(component) === message.prototype;
  const patchedAdd: HostPrototype["addMessageToChat"] = function (entry, options) {
    addMessageToChat.call(this, entry, options);
    const blocks = imageBlocks(entry);
    if (blocks.length === 0 || getCapabilities().images !== "kitty") return;
    const last = this.chatContainer?.children?.at(-1);
    if (!isMessage(last) || attached.has(last)) return;
    const gallery = new ImageGallery();
    gallery.setImages(blocks.map((block) => gallerySource(new Image(block.data, block.mimeType, plain), block)));
    attached.set(last, { gallery, textHeight: 0 });
  };
  const patchedRender: MessagePrototype["render"] = function (width) {
    const self = this as { children?: (Component & { paddingX?: number; setPaddingX?(padding: number): void })[]; outputPad?: number };
    const body = self.children?.[0];
    const pad = self.outputPad ?? 1;
    flattenPadding(body);
    if (body?.setPaddingX) body.setPaddingX(pad + 2);
    else if (body && typeof body.paddingX === "number" && body.paddingX !== pad + 2) {
      body.paddingX = pad + 2;
      body.invalidate();
    }
    const lines = withChevron(render.call(this, width), pad);
    rememberPrompt(lines, (this as { text?: unknown }).text);
    const state = attached.get(this);
    if (!state) return lines;
    state.textHeight = lines.length;
    return [...lines, "", ...state.gallery.render(width)];
  };
  const patchedMouse: NonNullable<MessagePrototype["handleMouse"]> = function (event) {
    const state = attached.get(this);
    const start = state ? state.textHeight + 1 : Infinity;
    if (state && event.y >= start) return state.gallery.handleMouse({ ...event, y: event.y - start });
    return handleMouse?.call(this, event);
  };
  hostProto.addMessageToChat = patchedAdd;
  messageProto.render = patchedRender;
  messageProto.handleMouse = patchedMouse;
  hostProto[installedMark] = { host: hostProto, message: messageProto, addMessageToChat, render, handleMouse };
  return () => {
    if (hostProto.addMessageToChat !== patchedAdd) return;
    delete hostProto[installedMark];
    hostProto.addMessageToChat = addMessageToChat;
    if (messageProto.render === patchedRender) messageProto.render = render;
    if (messageProto.handleMouse === patchedMouse) messageProto.handleMouse = handleMouse;
  };
}
