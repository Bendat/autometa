/** One `KEY=value` line of a `.env` file, with the line it starts on. */
export interface DotenvEntry {
  readonly key: string;
  readonly value: string;
  readonly line: number;
}

const isKeyChar = (char: string): boolean =>
  (char >= "A" && char <= "Z") || (char >= "a" && char <= "z") || (char >= "0" && char <= "9") || char === "_" || char === "." || char === "-";

/** `${NAME}` and `${NAME:-fallback}` in a value, from `lookup`. A name nothing defines is empty. */
const expand = (value: string, lookup: (name: string) => string | undefined): string => {
  let out = "";
  let at = 0;
  while (at < value.length) {
    const open = value.indexOf("${", at);
    const close = open === -1 ? -1 : value.indexOf("}", open + 2);
    if (open === -1 || close === -1) {
      out += value.slice(at);
      break;
    }
    out += value.slice(at, open);
    const inside = value.slice(open + 2, close);
    const split = inside.indexOf(":-");
    const name = split === -1 ? inside : inside.slice(0, split);
    const found = lookup(name.trim());
    out += found !== undefined && found !== "" ? found : split === -1 ? "" : inside.slice(split + 2);
    at = close + 1;
  }
  return out;
};

/** A line of a `.env` file that cannot be read: today, a quoted value that is never closed. */
export class DotenvSyntaxError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(message);
    this.name = "DotenvSyntaxError";
    this.line = line;
  }
}

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };

/**
 * The entries of a dotenv file: `KEY=value`, `export KEY=value`, comments with `#`, single-quoted values taken as
 * they are, double-quoted values with `\n` and friends (and a value may continue over several lines), and `${NAME}`
 * expanded from `override` first (the process environment: it wins over every file, so it wins here too), then from
 * earlier entries of the file, then from `lookup` (earlier files).
 *
 * A quoted value that is never closed throws a {@link DotenvSyntaxError} with the line it starts on.
 */
export const parseDotenv = (
  text: string,
  lookup: (name: string) => string | undefined = () => undefined,
  override: (name: string) => string | undefined = () => undefined
): DotenvEntry[] => {
  const lines = (text.startsWith("\uFEFF") ? text.slice(1) : text).split("\n");
  const entries: DotenvEntry[] = [];
  const seen = new Map<string, string>();
  const find = (name: string): string | undefined => override(name) ?? seen.get(name) ?? lookup(name);
  for (let index = 0; index < lines.length; index++) {
    let line = (lines[index] as string).replace(/\r$/u, "").trimStart();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    if (line.startsWith("export ") || line.startsWith("export\t")) {
      line = line.slice(7).trimStart();
    }
    let at = 0;
    while (at < line.length && isKeyChar(line[at] as string)) {
      at++;
    }
    const key = line.slice(0, at);
    let rest = line.slice(at).trimStart();
    if (key === "" || !rest.startsWith("=")) {
      continue;
    }
    rest = rest.slice(1).trimStart();
    const startLine = index + 1;
    let value: string;
    const quote = rest[0];
    if (quote === "'" || quote === '"') {
      let body = rest.slice(1);
      let close = quote === "'" ? body.indexOf("'") : closingQuote(body);
      // A quoted value may run over several lines.
      while (close === -1 && index + 1 < lines.length) {
        index++;
        body += `\n${(lines[index] as string).replace(/\r$/u, "")}`;
        close = quote === "'" ? body.indexOf("'") : closingQuote(body);
      }
      if (close === -1) {
        throw new DotenvSyntaxError(`the ${quote === "'" ? "single" : "double"}-quoted value of ${key} is never closed (put the closing ${quote} on the line, or remove the quote)`, startLine);
      }
      const inside = body.slice(0, close);
      value = quote === "'" ? inside : expand(unescape(inside), find);
    } else {
      // An unquoted value ends at a `#` that follows a space.
      let end = rest.length;
      for (let position = 0; position < rest.length; position++) {
        if (rest[position] === "#" && (position === 0 || rest[position - 1] === " " || rest[position - 1] === "\t")) {
          end = position;
          break;
        }
      }
      value = expand(rest.slice(0, end).trimEnd(), find);
    }
    seen.set(key, value);
    entries.push({ key, value, line: startLine });
  }
  return entries;
};

const closingQuote = (body: string): number => {
  for (let at = 0; at < body.length; at++) {
    if (body[at] === "\\") {
      at++;
    } else if (body[at] === '"') {
      return at;
    }
  }
  return -1;
};

const unescape = (text: string): string => {
  let out = "";
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    const next = text[at + 1];
    if (char === "\\" && next !== undefined && next in ESCAPES) {
      out += ESCAPES[next];
      at++;
    } else {
      out += char;
    }
  }
  return out;
};
