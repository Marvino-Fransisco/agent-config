import { getCapabilities, Image } from "@earendil-works/pi-tui";

const kittyStart = "\x1b_G";
const blue = (text: string) => `\x1b[38;2;90;175;255m${text}\x1b[39m`;
const frameMark = Symbol.for("agent-config/image-frame");

export function frameImageLines(lines: string[]) {
  if (lines.length === 0 || !lines[0].startsWith(kittyStart) || lines.slice(1).some((line) => line !== "")) return;
  const controls = /\x1b_G([^;]*);/.exec(lines[0])?.[1] ?? "";
  const columns = Number(/(?:^|,)c=(\d+)(?:,|$)/.exec(controls)?.[1]);
  if (!columns) return;
  const side = blue("│");
  const blank = " ".repeat(columns);
  return [
    blue(`╭${"─".repeat(columns)}╮`),
    `${side}${lines[0]}${blank}${side}`,
    ...lines.slice(1).map(() => `${side}${blank}${side}`),
    blue(`╰${"─".repeat(columns)}╯`),
  ];
}

type FramedPrototype = { render(width: number): string[]; [frameMark]?: (width: number) => string[] };

export function installImageFrame(target: { prototype: object } = Image) {
  const proto = target.prototype as FramedPrototype;
  if (proto[frameMark]) proto.render = proto[frameMark];
  const render = proto.render;
  const framed = new WeakMap<string[], string[]>();
  const patched = function (this: Image, width: number) {
    if (getCapabilities().images !== "kitty" || width < 6) return render.call(this, width);
    const lines = render.call(this, width - 2);
    let result = framed.get(lines);
    if (!result) {
      result = frameImageLines(lines) ?? lines;
      framed.set(lines, result);
    }
    return result;
  };
  proto.render = patched;
  proto[frameMark] = render;
  return () => {
    if (proto.render !== patched) return;
    proto.render = render;
    delete proto[frameMark];
  };
}
