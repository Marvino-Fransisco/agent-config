import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { encodeKitty, getCapabilities, setCapabilities, TuiAltScreen, type Component, type Terminal } from "@earendil-works/pi-tui";
import { installImagePreview } from "../extensions/ui/image-preview.ts";

const plainTheme = { fg: (_: string, value: string) => value, bg: (_: string, value: string) => value } as Theme;

function testPng(width: number, height: number) {
  const bytes = Buffer.alloc(4096);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}

test("fullscreen image press/release opens a centered bordered Kitty preview; Escape restores the transcript", async () => {
  const caps = getCapabilities();
  setCapabilities({ ...caps, images: "kitty" });
  let input!: (data: string) => void;
  const writes: string[] = [];
  const tui = new TuiAltScreen({
    columns: 100, rows: 30, start(onInput) { input = onInput; }, stop() {}, hideCursor() {}, showCursor() {},
    write: (data) => writes.push(data),
  } as Terminal);
  tui.start();
  const png = testPng(1600, 900);
  const inline = encodeKitty(png, { columns: 22, rows: 6, imageId: 42, moveCursor: false });
  tui.setLayoutRoot({ render: () => [`   ${inline}`, ...Array<string>(5).fill(""), "chat underneath"], invalidate() {} });
  const renderer = installImagePreview(tui, { ui: {
    custom: (factory, options) => new Promise<void>((resolve) => {
      const component = factory(tui, plainTheme, {} as never, () => {
        handle.hide();
        component.dispose?.();
        resolve();
      }) as Component & { dispose?: () => void };
      const handle = tui.showOverlay(component, options?.overlayOptions as never);
    }),
  } } as ExtensionContext)!;
  try {
    tui.renderNow();
    const row = tui.getScreenLines().findIndex((line) => line.includes(inline));
    assert.ok(row >= 0);
    const click = (x: number, y: number) => {
      input(`\x1b[<0;${x + 1};${y + 1}M`);
      input(`\x1b[<0;${x + 1};${y + 1}m`);
    };
    click(27, row + 2);
    await Promise.resolve();
    assert.equal(tui.hasOverlay(), false);
    input(`\x1b[<0;5;${row + 2}M`);
    input(`\x1b[<32;6;${row + 2}M`);
    input(`\x1b[<0;6;${row + 2}m`);
    await Promise.resolve();
    assert.equal(tui.hasOverlay(), false);
    click(6, row + 2);
    await Promise.resolve();
    tui.renderNow();
    const frame = tui.getScreenLines();
    assert.equal(tui.hasOverlay(), true);
    assert.ok(frame.some((line) => line.includes("╭ Image · 1600×900 ")));
    assert.ok(frame.some((line) => line.includes("Esc / click to close")));
    const enlarged = frame.find((line) => line.includes("\x1b_Ga=T"));
    assert.ok(enlarged?.includes(png.slice(0, 4096)));
    assert.ok(Number(/,c=(\d+)/.exec(enlarged!)?.[1]) > 22);
    assert.ok(!frame.some((line) => line.includes(inline)));
    input("\x1b");
    tui.renderNow();
    assert.equal(tui.hasOverlay(), false);
    assert.ok(writes.some((line) => line.includes("\x1b_Ga=d,d=I,i=")));
    assert.ok(tui.getScreenLines().some((line) => line.includes(inline)));
  } finally {
    renderer.dispose();
    tui.stop({ preserveScreen: true });
    setCapabilities(caps);
  }
});
