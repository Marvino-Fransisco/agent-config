import assert from "node:assert/strict";
import { test } from "node:test";
import { Container, getCapabilities, getCellDimensions, Image, setCapabilities, setCellDimensions, Spacer, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { galleryOf, installImageGallery } from "../extensions/ui/compat/image-gallery.ts";
import { createBitmap, decodePng, drawScaled, encodePng, fillRect } from "../extensions/ui/png.ts";

function solidPng(width: number, height: number, color: [number, number, number, number]) {
  const bitmap = createBitmap(width, height);
  fillRect(bitmap, { x: 0, y: 0, width, height }, color);
  return encodePng(bitmap);
}

class FakeTool extends Container {
  imageComponents: Component[] = [];
  imageSpacers: Component[] = [];
  selfRenderHeight = 0;
  shell: "default" | "self" = "default";
  images: { data: string; mimeType: string }[];
  constructor(images: { data: string; mimeType: string }[]) {
    super();
    this.images = images;
    this.updateDisplay();
  }
  hasRendererDefinition() { return this.shell === "self"; }
  getRenderShell() { return this.shell; }
  updateDisplay() {
    for (const component of [...this.imageComponents, ...this.imageSpacers]) this.removeChild(component);
    this.imageComponents = [];
    this.imageSpacers = [];
    for (const image of this.images) {
      const spacer = new Spacer(1);
      const component = new Image(image.data, image.mimeType, { fallbackColor: (text) => text }, { maxWidthCells: 60 });
      this.addChild(spacer);
      this.addChild(component);
      this.imageSpacers.push(spacer);
      this.imageComponents.push(component);
    }
  }
  render(width: number) {
    if (this.shell !== "self") return super.render(width);
    const lines = ["", "self content"];
    this.selfRenderHeight = 1;
    this.imageComponents.forEach((component, index) => lines.push(...this.imageSpacers[index].render(width), ...component.render(width)));
    return lines;
  }
  handleMouse(event: TuiMouseEvent) {
    if (this.shell === "self") return undefined;
    return super.handleMouse(event);
  }
}

const kittyStarts = (line: string) => line.match(/\x1b_Ga=T/g)?.length ?? 0;
const controls = (line: string) => /\x1b_G([^;]*);/.exec(line)?.[1] ?? "";
const field = (line: string, key: string) => Number(new RegExp(`(?:^|,)${key}=(\\d+)`).exec(controls(line))?.[1]);

function mouse(component: Component, type: "press" | "click", x: number, y: number) {
  return component.handleMouse?.({ type, button: "left", x, y, screenX: x, screenY: y, width: 120, height: 200, shift: false, alt: false, ctrl: false });
}

function click(component: Component, x: number, y: number) {
  const pressed = mouse(component, "press", x, y);
  mouse(component, "click", x, y);
  return pressed;
}

function withKitty(run: () => void) {
  const caps = getCapabilities();
  const cell = getCellDimensions();
  setCapabilities({ ...caps, images: "kitty" });
  setCellDimensions({ widthPx: 9, heightPx: 18 });
  try {
    run();
  } finally {
    setCapabilities(caps);
    setCellDimensions(cell);
  }
}

const sources = [
  { data: solidPng(320, 180, [255, 0, 0, 255]), mimeType: "image/png" },
  { data: solidPng(200, 300, [0, 255, 0, 255]), mimeType: "image/png" },
  { data: solidPng(400, 100, [0, 0, 255, 255]), mimeType: "image/png" },
];

test("png encode/decode round-trips and box-scales with alpha weighting", () => {
  const bitmap = createBitmap(4, 2);
  fillRect(bitmap, { x: 0, y: 0, width: 2, height: 2 }, [200, 100, 50, 255]);
  fillRect(bitmap, { x: 2, y: 0, width: 2, height: 2 }, [0, 0, 0, 0]);
  const decoded = decodePng(encodePng(bitmap));
  assert.deepEqual(decoded && [...decoded.pixels], [...bitmap.pixels]);
  const half = createBitmap(1, 1);
  drawScaled(half, bitmap, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual([...half.pixels], [200, 100, 50, 128]);
  assert.equal(decodePng("bm90IGEgcG5n"), undefined);
});

test("tool gallery uses result image blocks even when Pi hides Image fields", () => {
  class OpaqueTool extends FakeTool {
    get result() { return { content: this.images.map(source => ({ type: "image", ...source })) }; }
    updateDisplay() {
      super.updateDisplay();
      this.imageComponents = this.imageComponents.map(component => {
        this.removeChild(component);
        const opaque = { render: () => ["native"], invalidate() {} };
        this.addChild(opaque);
        return opaque;
      });
    }
  }
  withKitty(() => {
    const remove = installImageGallery(OpaqueTool);
    try {
      const tool = new OpaqueTool(sources);
      assert.equal(tool.render(120).filter(line => kittyStarts(line)).length, 1);
    } finally {
      remove();
    }
  });
});

test("unsupported tool prototypes are left untouched", () => {
  class FutureTool { render() { return ["native"]; } }
  const original = FutureTool.prototype.render;
  const remove = installImageGallery(FutureTool);
  try {
    assert.equal(FutureTool.prototype.render, original);
  } finally {
    remove();
  }
});

test("tool images render as one horizontal thumbnail strip with a single Kitty placement per line", () => {
  withKitty(() => {
    const remove = installImageGallery(FakeTool);
    try {
      const tool = new FakeTool(sources);
      const lines = tool.render(120);
      const imageLines = lines.filter((line) => kittyStarts(line) > 0);
      assert.equal(imageLines.length, 1);
      assert.ok(lines.every((line) => kittyStarts(line) <= 1));
      assert.equal(field(imageLines[0], "c"), 3 * 24 + 2 * 2);
      assert.ok(field(imageLines[0], "r") <= 10);
      assert.equal(galleryOf(tool)?.isExpanded(), false);

      const narrow = tool.render(30).filter((line) => kittyStarts(line) > 0);
      assert.equal(narrow.length, 3);
    } finally {
      remove();
    }
  });
});

test("clicking a thumbnail expands inline with a side column; thumbnails switch, the large image collapses", () => {
  withKitty(() => {
    const remove = installImageGallery(FakeTool);
    try {
      const tool = new FakeTool(sources);
      const lines = tool.render(120);
      const row = lines.findIndex((line) => kittyStarts(line) > 0);
      const gallery = galleryOf(tool)!;

      assert.equal(click(tool, 1, row - 1), undefined);
      assert.equal(click(tool, 2 + 1 + 26 + 3, row + 1)?.handled, true);
      assert.equal(gallery.isExpanded(), true);
      assert.equal(gallery.getSelected(), 1);

      const expanded = tool.render(120);
      const imageLines = expanded.filter((line) => kittyStarts(line) > 0);
      assert.equal(imageLines.length, 1);
      assert.ok(field(imageLines[0], "c") > 3 * 24);
      assert.ok(expanded.some((line) => line.includes("2/3 · click a thumbnail to switch")));

      const top = expanded.findIndex((line) => kittyStarts(line) > 0);
      const side = 2 + 1 + (117 - 21 - 2) + 2;
      const thumbs = [0, 1, 2].map(() => 0);
      let y = 0;
      for (let index = 0; index < 3; index++) {
        thumbs[index] = y;
        const bitmap = decodePng(sources[index].data)!;
        y += Math.max(2, Math.min(8, Math.ceil((21 * 9 * bitmap.height) / bitmap.width / 18))) + 1;
      }
      click(tool, side, top + thumbs[2]);
      assert.equal(gallery.getSelected(), 2);
      assert.equal(gallery.isExpanded(), true);

      click(tool, 4, top + 1);
      assert.equal(gallery.isExpanded(), false);
      assert.equal(tool.render(120).filter((line) => kittyStarts(line) > 0).length, 1);
    } finally {
      remove();
    }
  });
});

test("self-rendered tools route clicks below their content to the gallery", () => {
  withKitty(() => {
    const remove = installImageGallery(FakeTool);
    try {
      const tool = new FakeTool(sources.slice(0, 1));
      tool.shell = "self";
      const lines = tool.render(120);
      const row = lines.findIndex((line) => kittyStarts(line) > 0);
      assert.equal(row, 3);
      assert.equal(click(tool, 1, row - 1), undefined);
      assert.deepEqual(click(tool, 5, row + 1), { handled: true });
      assert.equal(galleryOf(tool)?.isExpanded(), true);
    } finally {
      remove();
    }
  });
});

test("without Kitty graphics, or with undecodable images, the original images stay", () => {
  const caps = getCapabilities();
  setCapabilities({ ...caps, images: null });
  const remove = installImageGallery(FakeTool);
  try {
    const tool = new FakeTool(sources);
    assert.equal(galleryOf(tool), undefined);
    assert.equal(tool.imageComponents.length, 3);
  } finally {
    remove();
    setCapabilities(caps);
  }
  withKitty(() => {
    const removeAgain = installImageGallery(FakeTool);
    try {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
      const tool = new FakeTool([sources[0], { data: jpeg, mimeType: "image/jpeg" }]);
      const lines = tool.render(120);
      assert.ok(galleryOf(tool));
      assert.ok(lines.some((line) => kittyStarts(line) === 1 && field(line, "c") > 24));
    } finally {
      removeAgain();
    }
  });
});

test("user messages with attached images show a clickable thumbnail strip under the text", async () => {
  const { installUserMessageImages, userGalleryOf } = await import("../extensions/ui/user-message-images.ts");
  class FakeMessage extends Container {
    render() { return ["  [image #1] [image #2]"]; }
  }
  class FakeMode {
    chatContainer = new Container();
    addMessageToChat(message: { role: string }) { if (message.role === "user") this.chatContainer.addChild(new FakeMessage()); }
  }
  withKitty(() => {
    const remove = installUserMessageImages(FakeMode, FakeMessage);
    try {
      const mode = new FakeMode();
      mode.addMessageToChat({ role: "user", content: [{ type: "text", text: "[image #1] [image #2]" }, { type: "image", ...sources[0] }, { type: "image", ...sources[1] }] } as never);
      mode.addMessageToChat({ role: "user", content: [{ type: "text", text: "no images" }] } as never);
      const [withImages, withoutImages] = mode.chatContainer.children;
      assert.equal(userGalleryOf(withoutImages), undefined);
      assert.deepEqual(withoutImages.render(120), ["  [image #1] [image #2]"]);
      const lines = withImages.render(120);
      assert.equal(lines[0], "  [image #1] [image #2]");
      assert.equal(lines[1], "");
      assert.equal(field(lines[2], "c"), 2 * 24 + 2);
      assert.equal(click(withImages, 2, 3)?.handled, true);
      assert.equal(userGalleryOf(withImages)?.isExpanded(), true);
    } finally {
      remove();
    }
  });
});

test("user messages reserve space for the chevron when Markdown lacks a padding setter", async () => {
  const { installUserMessageImages } = await import("../extensions/ui/user-message-images.ts");
  class Mode { addMessageToChat() {} }
  class Message {
    children = [{ paddingX: 1, invalidate() {} }];
    render(_width: number) { return [" ".repeat(this.children[0].paddingX) + "hello"]; }
  }
  const remove = installUserMessageImages(Mode, Message);
  try {
    const message = new Message();
    message.render(60);
    assert.equal(message.children[0].paddingX, 3);
  } finally {
    remove();
  }
});

test("flattenPadding removes vertical padding from real pi-tui boxes", async () => {
  const { Box, Text } = await import("@earendil-works/pi-tui");
  const { flattenPadding } = await import("../extensions/ui/compat/image-gallery.ts");
  const box = new Box(1, 1);
  box.addChild(new Text("hello", 0, 0));
  assert.equal(box.render(20).length, 3);
  flattenPadding(box as never);
  assert.equal(box.render(20).length, 1);
  const text = new Text("hi", 1, 1);
  assert.equal(text.render(20).length, 3);
  flattenPadding(text as never);
  assert.equal(text.render(20).length, 1);
  flattenPadding(undefined);
});
