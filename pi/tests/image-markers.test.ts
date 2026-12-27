import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import extension from "../extensions/ui/index.ts";
import { createImageMarkers } from "../extensions/ui/editor/image-markers.ts";
import { PipeCursorEditor } from "../extensions/ui/editor/pipe-cursor-editor.ts";

const dir = mkdtempSync(join(tmpdir(), "image-markers-"));
const first = join(dir, "pi-clipboard-one.png");
const second = join(dir, "shot two.jpg");
writeFileSync(first, Buffer.from("first"));
writeFileSync(second, Buffer.from("second"));

test("image paths become numbered markers that continue from the draft; other text is left alone", () => {
  const markers = createImageMarkers();
  assert.equal(markers.markers("hello", ""), undefined);
  assert.equal(markers.markers(join(dir, "missing.png"), ""), undefined);
  assert.equal(markers.markers(`${first}\nnot a path`, ""), undefined);
  assert.equal(markers.markers(first, ""), "[image #1]");
  assert.equal(markers.markers(`${first}\n${second.replace(" ", "\\ ")}`, "see [image #2]"), "[image #3] [image #4]");
  assert.equal(markers.markers(`'${second}'`, ""), "[image #1]");
});

test("markers in the submitted text attach their images once, in order", async () => {
  const markers = createImageMarkers();
  markers.markers(first, "");
  markers.markers(second, "[image #1]");
  const images = await markers.attach("[image #2] then [image #1] and [image #2] and [image #9]");
  assert.deepEqual(images.map((image) => [Buffer.from(image.data, "base64").toString(), image.mimeType]), [["second", "image/jpeg"], ["first", "image/png"]]);
});

test("the editor turns clipboard image pastes and dropped image paths into markers", () => {
  const editor = new PipeCursorEditor({ isIdle: () => true, abort: () => {}, imageMarkers: createImageMarkers() }, { requestRender() {} } as never, {} as never, { matches: () => false } as never);
  const state = editor as unknown as { text: string; lastInput?: string };
  state.text = "look";
  editor.insertTextAtCursor(first);
  assert.equal(state.text, "look [image #1]");
  editor.handleInput(`\x1b[200~${second.replace(" ", "\\ ")}\x1b[201~`);
  assert.equal(state.text, "look [image #1] [image #2]");
  assert.equal(state.lastInput, undefined);
  editor.handleInput("\x1b[200~plain text\x1b[201~");
  assert.equal(state.lastInput, "\x1b[200~plain text\x1b[201~");
  editor.insertTextAtCursor("plain");
  assert.equal(state.text, "look [image #1] [image #2]plain");
});

test("interactive input with markers is transformed to carry the images", async () => {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  const inputs: ((event: unknown, ctx: unknown) => unknown)[] = [];
  let editor: PipeCursorEditor | undefined;
  extension({
    registerCommand: () => {}, registerShortcut: () => {}, getCommands: () => [],
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => { if (name === "input") inputs.push(handler); else handlers.set(name, handler); },
    events: { on: () => () => {}, emit: () => {} },
  } as never);
  handlers.get("session_start")!({}, {
    mode: "rpc",
    ui: {
      setEditorComponent: (factory: (...args: unknown[]) => PipeCursorEditor) => { editor = factory({ requestRender() {} }, {}, { matches: () => false }); },
      setFooter: () => {}, setWidget: () => {}, setHeader: () => {}, setWorkingIndicator: () => {},
    },
    getContextUsage: () => undefined, isIdle: () => true,
    sessionManager: { getCwd: () => "/project", getBranch: () => [] },
  });
  editor!.insertTextAtCursor(first);
  const input = inputs[0];
  assert.equal(await input({ text: "no images", source: "interactive" }, {}), undefined);
  assert.equal(await input({ text: "[image #1]", source: "extension" }, {}), undefined);
  const result = await input({ text: "what is [image #1]", source: "interactive", images: [{ type: "image", data: "x", mimeType: "image/png" }] }, {}) as { action: string; text: string; images: { data: string }[] };
  assert.equal(result.action, "transform");
  assert.equal(result.text, "what is [image #1]");
  assert.deepEqual(result.images.map((image) => image.data), ["x", Buffer.from("first").toString("base64")]);
});

test("image patches are installed when the extension loads, before /reload rebuilds the chat", async () => {
  const { InteractiveMode, ToolExecutionComponent } = await import("@earendil-works/pi-coding-agent");
  const chatMethod = () => Reflect.get(InteractiveMode.prototype, "addMessageToChat");
  const toolMethod = () => Reflect.get(ToolExecutionComponent.prototype, "updateDisplay");
  const before = [chatMethod(), toolMethod()];
  extension({ registerCommand: () => {}, registerShortcut: () => {}, getCommands: () => [], on: () => {}, events: { on: () => () => {}, emit: () => {} } } as never);
  assert.notEqual(chatMethod(), before[0]);
  assert.notEqual(toolMethod(), before[1]);
});
