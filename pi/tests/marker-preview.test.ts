import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Container, getCapabilities, getCellDimensions, ScrollView, setCapabilities, setCellDimensions, Text, TuiAltScreen, VStack, type Component, type Terminal } from "@earendil-works/pi-tui";
import { createMarkerPreview } from "../extensions/ui/editor/marker-preview.ts";
import { markerAt } from "../extensions/ui/editor/image-markers.ts";
import { createBitmap, encodePng, fillRect } from "../extensions/ui/png.ts";

const dir = mkdtempSync(join(tmpdir(), "marker-preview-"));
const png = join(dir, "shot.png");
const bitmap = createBitmap(320, 200);
fillRect(bitmap, { x: 0, y: 0, width: 320, height: 200 }, [200, 50, 50, 255]);
writeFileSync(png, Buffer.from(encodePng(bitmap), "base64"));

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
};

test("cursor touching a marker resolves its id; elsewhere it does not", () => {
  const line = "see [image #2] and [image #10]";
  assert.equal(markerAt(line, 4), undefined);
  assert.equal(markerAt(line, 5), 2);
  assert.equal(markerAt(line, 14), 2);
  assert.equal(markerAt(line, 15), undefined);
  assert.equal(markerAt(line, line.length), 10);
});

test("a marker preview floats bottom-right just above the editor rule and hides again", async () => {
  const caps = getCapabilities();
  const cell = getCellDimensions();
  setCapabilities({ ...caps, images: "kitty" });
  setCellDimensions({ widthPx: 9, heightPx: 18 });
  const writes: string[] = [];
  const tui = new TuiAltScreen({
    columns: 100, rows: 30, start() {}, stop() {}, hideCursor() {}, showCursor() {}, write: (data: string) => writes.push(data),
  } as unknown as Terminal);
  const editor: Component = { render: () => ["───", "draft", "───"], invalidate() {} };
  const editorContainer = new Container();
  editorContainer.addChild(editor);
  const transcript = new Container();
  for (let i = 0; i < 40; i++) transcript.addChild(new Text(`line ${i}`, 0, 0));
  tui.setLayoutRoot(new VStack([
    { component: new ScrollView(transcript, { follow: "end", primary: true }), basis: 0, grow: 1, shrink: 1, minSize: 1 },
    { component: new VStack([{ component: editorContainer, shrink: 1, minSize: 3 }, { component: new Text("footer", 0, 0), shrink: 1, minSize: 0 }]), basis: "auto", grow: 0, shrink: 1, minSize: 1 },
  ]));
  tui.start();
  const preview = createMarkerPreview(tui, editor);
  try {
    tui.renderNow();
    preview.update(png, 3);
    await until(() => { preview.update(png, 3); return tui.hasOverlay(); });
    tui.renderNow();
    tui.renderNow();
    const screen = tui.getScreenLines();
    const rule = 30 - 1 - 3;
    const imageRow = screen.findIndex((line) => line.includes("\x1b_G"));
    assert.ok(imageRow >= 0);
    const rows = Number(/,r=(\d+)/.exec(screen[imageRow])?.[1]);
    assert.equal(imageRow + rows, rule);
    assert.match(screen[imageRow], /line \d+/);
    assert.ok(screen[imageRow].indexOf("\x1b_G") > screen[imageRow].indexOf("line"));
    const uploads = writes.join("").match(/\x1b_Ga=T/g)?.length ?? 0;
    transcript.addChild(new Text("streamed", 0, 0));
    tui.requestRender();
    tui.renderNow();
    tui.renderNow();
    assert.equal(writes.join("").match(/\x1b_Ga=T/g)?.length ?? 0, uploads, "redraws reuse the uploaded thumbnail");
    let selected = true;
    Object.defineProperty(tui, "hasActiveSelection", { value: () => selected, configurable: true });
    tui.requestRender(true);
    tui.renderNow();
    assert.ok(!tui.getScreenLines().some((line) => line.includes("\x1b_G")), "selecting text hides the preview");
    selected = false;
    tui.requestRender(true);
    tui.renderNow();
    assert.ok(tui.getScreenLines().some((line) => line.includes("\x1b_G")), "the preview returns when the selection clears");
    preview.update(undefined, 3);
    tui.renderNow();
    assert.equal(tui.hasOverlay(), false);
    assert.ok(!tui.getScreenLines().some((line) => line.includes("\x1b_G")));
  } finally {
    preview.dispose();
    tui.stop({ preserveScreen: true });
    setCapabilities(caps);
    setCellDimensions(cell);
  }
});
