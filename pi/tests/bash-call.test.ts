import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";
import { Container, Spacer, Text } from "@earendil-works/pi-tui";
import { bashCallLines, bashMeta, compactBash, countOutputLines, formatElapsed } from "../extensions/ui/bash-call.ts";

const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
const plain = (lines: string[]) => lines.map((line) => stripVTControlCharacters(line));

test("formats elapsed time and output line counts", () => {
  assert.equal(formatElapsed(5_234), "5.2s");
  assert.equal(formatElapsed(16_000), "16s");
  assert.equal(bashMeta({ startedAt: 0, outputLines: 40 }, 16_000), "(16s · 40 lines)");
  assert.equal(bashMeta({ startedAt: 1_000, outputLines: 1 }, undefined, 3_500), "(2.5s · 1 line)");
  assert.equal(bashMeta({}, undefined), "");
  assert.equal(countOutputLines({ content: [{ type: "text", text: "a\nb\nc\n" }] } as never), 3);
  assert.equal(countOutputLines({ content: [{ type: "text", text: "a" }], details: { truncation: { truncated: true, totalLines: 900 } } } as never), 900);
});

test("collapsed commands stay on one line with an ellipsis; expanded commands wrap in full", () => {
  const command = `cd '/Users/someone/Documents/work/projects/very/long/path' && npm test\ngit status`;
  const [line] = plain(bashCallLines(command, "(16s · 40 lines)", 50, false, theme));
  assert.equal(line.length, 50);
  assert.match(line, /^\$ cd '\/Users\/someone.*… \(16s · 40 lines\)$/);
  assert.deepEqual(plain(bashCallLines("ls", "(0.1s · 2 lines)", 50, false, theme)), ["$ ls (0.1s · 2 lines)"]);
  const open = plain(bashCallLines(command, "(16s)", 30, true, theme));
  assert.ok(open.length > 2);
  assert.match(open.join(" "), /git status \(16s\)$/);
});

test("compact bash renderer keeps the built-in output but moves the timer into the call line", () => {
  const base = {
    renderResult() {
      const box = new Container();
      box.addChild(new Text("output", 0, 0));
      box.addChild(new Text("\n\x1b[38;2;130;130;130mTook 2.0s\x1b[39m", 0, 0));
      return box;
    },
  };
  const renderers = compactBash(base as never);
  const context = { args: { command: "npm test" }, state: {}, executionStarted: true, expanded: false, durationMs: 2_000, isError: false, lastComponent: undefined } as any;
  const call = renderers.renderCall!({ command: "npm test" }, theme as never, context);
  const result = renderers.renderResult!({ content: [{ type: "text", text: "a\nb" }] } as never, { expanded: false, isPartial: false }, theme as never, context) as Container;
  assert.equal(result.children.length, 1);
  assert.deepEqual(plain(call.render(60) as string[]), ["$ npm test (2.0s · 2 lines)"]);
  context.lastComponent = call;
  assert.equal(renderers.renderCall!({ command: "npm test" }, theme as never, context), call);
});

test("compact bash output starts right under the command line", () => {
  const collapsed = compactBash({ renderResult() { const box = new Container(); box.addChild(new Spacer(1)); box.addChild(new Text("out", 0, 0)); return box; } } as never);
  const expanded = compactBash({ renderResult() { const box = new Container(); box.addChild(new Text("\nout", 0, 0)); return box; } } as never);
  const context = () => ({ args: { command: "ls" }, state: {}, executionStarted: true, expanded: false, durationMs: 0, isError: false, lastComponent: undefined }) as any;
  for (const renderers of [collapsed, expanded]) {
    const result = renderers.renderResult!({ content: [{ type: "text", text: "out" }] } as never, { expanded: false, isPartial: false }, theme as never, context()) as Container;
    assert.deepEqual(plain(result.render(20)).map((line) => line.trimEnd()), ["out"]);
  }
});
