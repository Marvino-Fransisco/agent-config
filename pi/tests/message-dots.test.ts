import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";
import { Box, Text } from "@earendil-works/pi-tui";
import { installAssistantDots, setDotPainter, withDot } from "../extensions/ui/message-dots.ts";
import { installImageGallery } from "../extensions/ui/compat/image-gallery.ts";

setDotPainter((status, text) => `<${status}>${text}`);

test("withDot marks the first text line and indents the rest, keeping prompt zones first", () => {
  const zone = "\x1b]133;A\x07";
  assert.deepEqual(withDot(["", `${zone}read file`, "body", ""], "success"), ["", `${zone}<success>⏺ read file`, "  body", ""]);
  assert.deepEqual(withDot(["", ""], "error"), ["", ""]);
  assert.deepEqual(withDot(["run"], "pending", 0), ["<pending>⏺ run"]);
  assert.deepEqual(withDot(["run"], "pending", 800), ["<pending>  run"]);
  assert.deepEqual(withDot(["ok"], "success", 800), ["<success>⏺ ok"]);
});

test("assistant messages get a dot and render two columns narrower", () => {
  class Assistant { widths: number[] = []; render(width: number) { this.widths.push(width); return ["answer"]; } }
  const remove = installAssistantDots(Assistant);
  const message = new Assistant();
  assert.deepEqual(message.render(40), ["<text>⏺ answer"]);
  assert.deepEqual(message.widths, [38]);
  remove();
  assert.deepEqual(new Assistant().render(40), ["answer"]);
});

test("collapsed tools drop background and vertical padding; expanded tools keep Pi's defaults", () => {
  const bg = (text: string) => `\x1b[44m${text}\x1b[49m`;
  class Tool {
    children: Box[] = [];
    imageComponents = [];
    imageSpacers = [];
    expanded = false;
    isPartial = false;
    result = { isError: true };
    contentBox = new Box(1, 1, bg);
    constructor() { this.contentBox.addChild(new Text("bash ls", 0, 0)); this.children.push(this.contentBox); this.updateDisplay(); }
    addChild(child: Box) { this.children.push(child); }
    removeChild() {}
    updateDisplay() { this.contentBox.setBgFn(bg); this.contentBox.setPaddingX(1); }
    render(width: number) { return this.children.flatMap((child) => child.render(width)); }
  }
  const remove = installImageGallery(Tool);
  try {
    const tool = new Tool();
    tool.updateDisplay();
    assert.deepEqual(tool.render(20).map((line) => stripVTControlCharacters(line).trimEnd()), ["<error>⏺ bash ls"]);
    tool.expanded = true;
    tool.updateDisplay();
    const open = tool.render(20);
    assert.equal(open.length, 3);
    assert.ok(open[0].startsWith("  \x1b[44m" + " ".repeat(18)));
    assert.ok(open[1].startsWith("<error>⏺ \x1b[44m bash ls"));
    assert.ok(open[2].startsWith("  \x1b[44m" + " ".repeat(18)));
  } finally {
    remove();
  }
});

test("withChevron swaps the left gap of the first text line for a chevron", async () => {
  const { withChevron } = await import("../extensions/ui/message-dots.ts");
  const zone = "\x1b]133;A\x07";
  assert.deepEqual(withChevron([`${zone}\x1b[44m   \x1b[37mhello`, "\x1b[44m   more"], 1), [`${zone}\x1b[44m <pending>❯ \x1b[37mhello`, "\x1b[44m   more"]);
  assert.deepEqual(withChevron(["x"], 1), ["x"]);
});

test("assistant text drops Pi's left pad so it lines up with tool commands", () => {
  class Assistant {
    outputPad = 1;
    setOutputPad(padding: number) { this.outputPad = padding; }
    render(_width: number) { return [`${" ".repeat(this.outputPad)}answer`]; }
  }
  const remove = installAssistantDots(Assistant);
  try {
    assert.deepEqual(new Assistant().render(40), ["<text>⏺ answer"]);
  } finally {
    remove();
  }
});
