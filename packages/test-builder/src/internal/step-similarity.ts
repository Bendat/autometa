import type { StepExpression } from "@autometa/scopes";

/**
 * Placeholder-aware similarity between a Gherkin step text and a step expression.
 *
 * Parameters ({string}, {int}, custom types, regex groups, ...) are treated as
 * wildcards that may consume any span of the step text at no cost, optional text
 * `(s)` may be skipped for free and `a/b` alternatives are scored by their best
 * variant. Only the literal words of an expression contribute to the distance.
 */

type PatternElement =
  | { readonly kind: "char"; readonly ch: string; readonly optional: boolean }
  | { readonly kind: "param" };

export interface StepSimilarity {
  /** Number of literal edits needed (parameters are free). */
  readonly distance: number;
  /** 0..1, 1 meaning the literal parts are identical. */
  readonly similarity: number;
  /** Number of literal characters in the best variant; higher means more specific. */
  readonly specificity: number;
}

const MAX_VARIANTS = 16;
const REGEX_CLASS_ESCAPES = new Set(["d", "w", "s", "D", "W", "S", "b", "B"]);

export function normalizeStepText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function scoreStepAgainstExpression(
  stepText: string,
  expression: StepExpression
): StepSimilarity {
  const text = normalizeStepText(stepText);
  const variants =
    typeof expression === "string"
      ? expandCucumberExpression(expression)
      : expandRegularExpression(expression);

  let best: StepSimilarity | undefined;
  for (const variant of variants) {
    const scored = scoreVariant(text, variant);
    if (
      !best ||
      scored.similarity > best.similarity ||
      (scored.similarity === best.similarity && scored.specificity > best.specificity)
    ) {
      best = scored;
    }
  }
  return best ?? { distance: text.length, similarity: 0, specificity: 0 };
}

function scoreVariant(text: string, pattern: readonly PatternElement[]): StepSimilarity {
  const n = text.length;
  const m = pattern.length;
  const width = m + 1;
  const dist = new Int32Array((n + 1) * width);
  const used = new Int32Array((n + 1) * width); // step chars swallowed by parameters
  // Cost of being inside a parameter that is currently consuming characters.
  const pDist = new Int32Array((n + 1) * width);
  const pUsed = new Int32Array((n + 1) * width);
  const INF = 1 << 28;
  pDist.fill(INF);

  const relax = (
    idx: number,
    cost: number,
    swallowed: number,
    d: Int32Array,
    u: Int32Array
  ): void => {
    const current = d[idx] as number;
    if (cost < current || (cost === current && swallowed < (u[idx] as number))) {
      d[idx] = cost;
      u[idx] = swallowed;
    }
  };

  let specificity = 0;
  for (const element of pattern) {
    if (element.kind === "char") {
      specificity++;
    }
  }

  dist.fill(INF);
  dist[0] = 0;
  for (let i = 1; i <= n; i++) {
    // Leading step characters with no pattern: each is an extra character.
    dist[i * width] = i;
    used[i * width] = 0;
  }

  for (let j = 1; j <= m; j++) {
    const element = pattern[j - 1] as PatternElement;
    for (let i = 0; i <= n; i++) {
      const here = i * width + j;
      const left = i * width + (j - 1);
      if (element.kind === "param") {
        // Empty parameter: small penalty, the argument is probably missing.
        relax(here, (dist[left] as number) + 1, used[left] as number, dist, used);
        if (i > 0) {
          const diag = (i - 1) * width + (j - 1);
          const up = (i - 1) * width + j;
          relax(
            here,
            dist[diag] as number,
            (used[diag] as number) + 1,
            pDist,
            pUsed
          );
          relax(
            here,
            pDist[up] as number,
            (pUsed[up] as number) + 1,
            pDist,
            pUsed
          );
          relax(here, pDist[here] as number, pUsed[here] as number, dist, used);
        }
      } else {
        relax(
          here,
          (dist[left] as number) + (element.optional ? 0 : 1),
          used[left] as number,
          dist,
          used
        );
        if (i > 0) {
          const diag = (i - 1) * width + (j - 1);
          const up = (i - 1) * width + j;
          const sub = text[i - 1] === element.ch ? 0 : 1;
          relax(here, (dist[diag] as number) + sub, used[diag] as number, dist, used);
          relax(here, (dist[up] as number) + 1, used[up] as number, dist, used);
        }
      }
    }
  }

  const last = n * width + m;
  const distance = dist[last] as number;
  const literalStep = n - (used[last] as number);
  const denominator = Math.max(literalStep, specificity, 1);
  const similarity =
    specificity === 0 ? 0 : Math.max(0, Math.min(1, 1 - distance / denominator));
  return { distance, similarity, specificity };
}

// ---------------------------------------------------------------------------
// Cucumber expressions
// ---------------------------------------------------------------------------

function expandCucumberExpression(source: string): PatternElement[][] {
  let variants: PatternElement[][] = [[]];
  const words = source.split(/(\s+)/);

  for (const word of words) {
    if (word.length === 0) {
      continue;
    }
    if (/^\s+$/.test(word)) {
      variants = variants.map((variant) => [...variant, literal(" ")]);
      continue;
    }
    const alternatives = splitAlternatives(word).map(parseCucumberFragment);
    const next: PatternElement[][] = [];
    outer: for (const variant of variants) {
      for (const alternative of alternatives) {
        if (next.length >= MAX_VARIANTS) {
          break outer;
        }
        next.push([...variant, ...alternative]);
      }
    }
    variants = next.length > 0 ? next : variants;
  }

  return variants.map(tidy);
}

function splitAlternatives(word: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (let i = 0; i < word.length; i++) {
    const ch = word[i] as string;
    if (ch === "\\" && i + 1 < word.length) {
      current += ch + word[i + 1];
      i++;
      continue;
    }
    if (ch === "{" || ch === "(") {
      depth++;
    } else if ((ch === "}" || ch === ")") && depth > 0) {
      depth--;
    }
    if (ch === "/" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  // A lone "/" (e.g. "and/or" typed with spaces) is not an alternation.
  return parts.every((part) => part.length > 0) ? parts : [word];
}

function parseCucumberFragment(fragment: string): PatternElement[] {
  const elements: PatternElement[] = [];
  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i] as string;
    if (ch === "\\" && i + 1 < fragment.length) {
      elements.push(literal(fragment[i + 1] as string));
      i++;
    } else if (ch === "{") {
      const close = fragment.indexOf("}", i);
      if (close === -1) {
        elements.push(literal(ch));
      } else {
        elements.push({ kind: "param" });
        i = close;
      }
    } else if (ch === "(") {
      const close = fragment.indexOf(")", i);
      if (close === -1) {
        elements.push(literal(ch));
      } else {
        for (const inner of fragment.slice(i + 1, close)) {
          elements.push({ kind: "char", ch: inner.toLowerCase(), optional: true });
        }
        i = close;
      }
    } else {
      elements.push(literal(ch));
    }
  }
  return elements;
}

// ---------------------------------------------------------------------------
// Regular expressions
// ---------------------------------------------------------------------------

function expandRegularExpression(expression: RegExp): PatternElement[][] {
  const branches = splitRegexBranches(expression.source).slice(0, MAX_VARIANTS);
  return branches.map((branch) => tidy(parseRegexBranch(branch)));
}

function splitRegexBranches(source: string): string[] {
  const branches: string[] = [];
  let current = "";
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i] as string;
    if (ch === "\\" && i + 1 < source.length) {
      current += ch + source[i + 1];
      i++;
      continue;
    }
    if (inClass) {
      inClass = ch !== "]";
    } else if (ch === "[") {
      inClass = true;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")" && depth > 0) {
      depth--;
    } else if (ch === "|" && depth === 0) {
      branches.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  branches.push(current);
  return branches;
}

function parseRegexBranch(branch: string): PatternElement[] {
  const elements: PatternElement[] = [];
  let i = 0;

  const skipQuantifier = (): string => {
    const ch = branch[i];
    if (ch === "?" || ch === "*" || ch === "+") {
      i++;
      if (branch[i] === "?") {
        i++;
      }
      return ch;
    }
    if (ch === "{") {
      const close = branch.indexOf("}", i);
      if (close !== -1 && /^\{\d+(,\d*)?\}$/.test(branch.slice(i, close + 1))) {
        const quantifier = branch.slice(i, close + 1);
        i = close + 1;
        return quantifier.startsWith("{0") ? "?" : "+";
      }
    }
    return "";
  };

  while (i < branch.length) {
    const ch = branch[i] as string;
    if (ch === "^" || ch === "$") {
      i++;
    } else if (ch === "\\" && i + 1 < branch.length) {
      const next = branch[i + 1] as string;
      i += 2;
      if (REGEX_CLASS_ESCAPES.has(next)) {
        if (next !== "b" && next !== "B") {
          elements.push({ kind: "param" });
          skipQuantifier();
        }
      } else {
        pushLiteral(elements, next, skipQuantifier());
      }
    } else if (ch === "(") {
      let depth = 0;
      let j = i;
      let inClass = false;
      for (; j < branch.length; j++) {
        const c = branch[j] as string;
        if (c === "\\") {
          j++;
        } else if (inClass) {
          inClass = c !== "]";
        } else if (c === "[") {
          inClass = true;
        } else if (c === "(") {
          depth++;
        } else if (c === ")") {
          depth--;
          if (depth === 0) {
            break;
          }
        }
      }
      i = Math.min(j + 1, branch.length);
      elements.push({ kind: "param" });
      skipQuantifier();
    } else if (ch === "[") {
      let j = i + 1;
      while (j < branch.length && branch[j] !== "]") {
        j += branch[j] === "\\" ? 2 : 1;
      }
      i = Math.min(j + 1, branch.length);
      elements.push({ kind: "param" });
      skipQuantifier();
    } else if (ch === ".") {
      i++;
      elements.push({ kind: "param" });
      skipQuantifier();
    } else {
      i++;
      pushLiteral(elements, ch, skipQuantifier());
    }
  }
  return elements;
}

function pushLiteral(elements: PatternElement[], ch: string, quantifier: string): void {
  elements.push({
    kind: "char",
    ch: ch.toLowerCase(),
    optional: quantifier === "?" || quantifier === "*",
  });
}

// ---------------------------------------------------------------------------

function literal(ch: string): PatternElement {
  return { kind: "char", ch: ch.toLowerCase(), optional: false };
}

/** Collapses repeated spaces, trims, and merges adjacent parameters. */
function tidy(elements: readonly PatternElement[]): PatternElement[] {
  const out: PatternElement[] = [];
  for (const element of elements) {
    const prev = out[out.length - 1];
    if (element.kind === "param" && prev?.kind === "param") {
      continue;
    }
    if (element.kind === "char" && /\s/.test(element.ch)) {
      if (prev?.kind === "char" && prev.ch === " ") {
        continue;
      }
      out.push({ kind: "char", ch: " ", optional: element.optional });
      continue;
    }
    out.push(element);
  }
  while (out[0]?.kind === "char" && out[0].ch === " ") {
    out.shift();
  }
  while (out[out.length - 1]?.kind === "char" && (out[out.length - 1] as { ch: string }).ch === " ") {
    out.pop();
  }
  return out;
}
