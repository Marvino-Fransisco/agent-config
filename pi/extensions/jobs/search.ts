export type Range = [number, number];
export interface Match { score: number; ranges: Range[] }

const conceptGroups = [
  "error err errors fail failure failed failing exception panic fatal crash crashed traceback stacktrace enoent eaddrinuse refused abort aborted broken",
  "warn warning warnings deprecated deprecation caution",
  "ready listen listening started running serving server localhost port http https url",
  "done finish finished complete completed success succeeded successful pass passed passing ok built compiled",
  "test tests testing spec specs assert assertion expect suite jest vitest mocha pytest",
  "build building compile compiling bundle bundling tsc webpack vite esbuild rollup",
  "install installing installed npm pnpm yarn dependency dependencies package packages module modules",
  "stop stopped kill killed terminate terminated exit exited sigterm sigkill shutdown",
  "slow timeout timed hang hanging latency",
  "connect connection connected socket network request response fetch",
  "db database postgres postgresql sql query migration migrate mysql sqlite redis",
  "change changed watch watching reload reloaded rebuild rebuilt hmr",
];

export function stem(word: string) {
  let value = word.toLowerCase();
  if (value.length > 5 && value.endsWith("ing")) value = value.slice(0, -3);
  else if (value.length > 4 && value.endsWith("ed")) value = value.slice(0, -2);
  else if (value.length > 4 && value.endsWith("es")) value = value.slice(0, -2);
  else if (value.length > 3 && value.endsWith("s") && !value.endsWith("ss")) value = value.slice(0, -1);
  return value;
}

const concepts = new Map<string, Set<string>>();
for (const group of conceptGroups) {
  const stems = new Set(group.split(" ").map(stem));
  for (const word of stems) {
    const merged = concepts.get(word) ?? new Set<string>();
    for (const other of stems) merged.add(other);
    concepts.set(word, merged);
  }
}

export function editDistance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous2: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, previous2[j - 2] + 1);
      current.push(value);
      best = Math.min(best, value);
    }
    if (best > limit) return limit + 1;
    previous2 = previous;
    previous = current;
  }
  return previous[b.length];
}

function isSubsequence(term: string, text: string) {
  let index = 0;
  for (const char of text) if (char === term[index]) index++;
  return index === term.length;
}

function tokens(text: string) {
  const result: { start: number; end: number; words: string[] }[] = [];
  for (const match of text.matchAll(/[A-Za-z0-9]+/g)) {
    const raw = match[0];
    const parts = raw.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])|(?<=[0-9])(?=[A-Za-z])/).map((part) => part.toLowerCase());
    result.push({ start: match.index, end: match.index + raw.length, words: [...new Set([raw.toLowerCase(), ...parts])] });
  }
  return result;
}

interface Term { raw: string; stem: string; related: Set<string> }

function termScore(term: Term, word: string) {
  const wordStem = stem(word);
  if (word === term.raw || wordStem === term.stem) return 1;
  if (term.raw.length >= 2 && word.startsWith(term.raw)) return 0.85;
  if (term.related.has(wordStem)) return 0.7;
  if (term.raw.length >= 3 && word.includes(term.raw)) return 0.65;
  if (term.raw.length >= 4) {
    const limit = term.raw.length >= 7 ? 2 : 1;
    if (editDistance(wordStem, term.stem, limit) <= limit || editDistance(word, term.raw, limit) <= limit) return 0.55;
  }
  return 0;
}

export function createMatcher(query: string) {
  const phrase = query.trim().toLowerCase();
  const terms: Term[] = [...new Set(phrase.split(/[^a-z0-9]+/).filter(Boolean))].map((raw) => {
    const termStem = stem(raw);
    return { raw, stem: termStem, related: concepts.get(termStem) ?? new Set<string>() };
  });
  if (terms.length === 0) return;
  return {
    terms,
    match(text: string, options: { loose?: boolean } = {}): Match | undefined {
      const lower = text.toLowerCase();
      const ranges: Range[] = [];
      let score = 0;
      const words = tokens(text);
      for (const term of terms) {
        let best = 0;
        for (const token of words) {
          const value = Math.max(...token.words.map((word) => termScore(term, word)));
          if (value <= 0) continue;
          ranges.push([token.start, token.end]);
          best = Math.max(best, value);
        }
        if (best === 0 && options.loose && term.raw.length >= 2 && isSubsequence(term.raw, lower)) best = 0.3;
        if (best === 0) return;
        score += best;
      }
      const at = phrase.length >= 3 ? lower.indexOf(phrase) : -1;
      if (at >= 0) { score += 1; ranges.push([at, at + phrase.length]); }
      return { score, ranges: mergeRanges(ranges) };
    },
  };
}

export type Matcher = NonNullable<ReturnType<typeof createMatcher>>;

export function mergeRanges(ranges: Range[]) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

export function highlight(text: string, ranges: Range[], mark: (value: string) => string) {
  let result = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    result += text.slice(cursor, start) + mark(text.slice(start, end));
    cursor = end;
  }
  return result + text.slice(cursor);
}
