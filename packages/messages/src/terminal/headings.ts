import type { ScenarioView } from "../view/types.js";
import type { Style } from "./style.js";

const UNNAMED = "(unnamed)";

/**
 * Writes the headings above a scenario (its feature, rule and outline) the first time the scenario is under them,
 * and again when a scenario of another feature came between. Scenarios arrive in the order they finish, so two
 * features can interleave; each switch writes the heading again, which is how a reader knows where a line belongs.
 */
export class Headings {
  private feature: string | undefined;
  private rule: string | undefined;
  private outline: string | undefined;

  constructor(
    private readonly write: (line: string) => void,
    private readonly style: Style
  ) {}

  /** Writes what is new above `view` and returns how deep the scenario's own line sits (0 is the left edge). */
  enter(view: ScenarioView): number {
    const featureKey = view.feature.uri ?? view.feature.name;
    if (featureKey !== this.feature) {
      this.write(this.line(0, view.feature.keyword, view.feature.name));
      this.feature = featureKey;
      this.rule = undefined;
      this.outline = undefined;
    }
    let depth = 1;
    if (view.rule) {
      if (view.rule.name !== this.rule) {
        this.write(this.line(depth, view.rule.keyword, view.rule.name));
        this.rule = view.rule.name;
        this.outline = undefined;
      }
      depth += 1;
    } else {
      this.rule = undefined;
    }
    if (view.outline) {
      const key = `${this.rule ?? ""}\u0000${view.outline.name}`;
      if (key !== this.outline) {
        this.write(this.line(depth, view.outline.keyword, view.outline.name));
        this.outline = key;
      }
      depth += 1;
    } else {
      this.outline = undefined;
    }
    return depth;
  }

  reset(): void {
    this.feature = undefined;
    this.rule = undefined;
    this.outline = undefined;
  }

  private line(depth: number, keyword: string, name: string): string {
    const indent = "  ".repeat(depth);
    const shown = name.length > 0 ? name : UNNAMED;
    // A heading with no keyword (a plain Playwright test's describe) is its name, in bold.
    return keyword.length > 0 ? `${indent}${this.style.bold(`${keyword}:`)} ${shown}` : `${indent}${this.style.bold(shown)}`;
  }
}
