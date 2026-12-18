import assert from "node:assert/strict";
import { test } from "node:test";
import { getCapabilities, Image, setCapabilities, visibleWidth } from "@earendil-works/pi-tui";
import { installImageFrame } from "../extensions/ui/image-frame.ts";

function testPng(width: number, height: number) {
  const bytes = Buffer.alloc(4096);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}

test("inline Kitty images get a blue rounded frame that keeps the image width and can be removed", () => {
  const caps = getCapabilities();
  setCapabilities({ ...caps, images: "kitty" });
  const remove = installImageFrame(Image);
  try {
    const image = new Image(testPng(1600, 900), "image/png", { fallbackColor: (text) => text }, { maxWidthCells: 20 });
    const lines = image.render(60);
    assert.equal(image.render(60), lines);
    const columns = Number(/,c=(\d+)/.exec(lines[1])?.[1]);
    assert.ok(columns > 0 && columns <= 20);
    assert.equal(lines[0], `\x1b[38;2;90;175;255m╭${"─".repeat(columns)}╮\x1b[39m`);
    assert.equal(lines.at(-1), `\x1b[38;2;90;175;255m╰${"─".repeat(columns)}╯\x1b[39m`);
    assert.ok(lines[1].startsWith("\x1b[38;2;90;175;255m│\x1b[39m\x1b_Ga=T"));
    for (const line of lines.slice(1, -1)) assert.equal(visibleWidth(line.replace(/\x1b_G[^\x1b]*\x1b\\/g, "")), columns + 2);
    remove();
    image.invalidate();
    assert.ok(image.render(60)[0].startsWith("\x1b_Ga=T"));
  } finally {
    remove();
    setCapabilities(caps);
  }
});
