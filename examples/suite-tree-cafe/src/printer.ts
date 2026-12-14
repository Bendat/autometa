import { defineFacet, defineMatcher, packageFixture } from "@autometa/autometa";

/**
 * The receipt printer, written the way a package would ship one (`@acme/printer`): a fixture that gives a project the printer,
 * and the assertions about what the printer produces, so the project writes nothing but the fixture. It is local to the example,
 * where a real package would be a dependency.
 */
const TAPE_WIDTH = 32;

export class Printer {
  readonly lines: string[] = [];
  print(line: string): void {
    this.lines.push(line);
  }
  last(): string {
    return this.lines[this.lines.length - 1] ?? "";
  }
}

/** `ensure(printer.last()).toFitTheTape()`: a matcher of the package, brought to every node that has the fixture. */
const printerMatchers = {
  toFitTheTape: defineMatcher({ check: (actual: string) => ({ pass: actual.length <= TAPE_WIDTH }) }),
};

/** `ensure.tape.shows(printer, "...")`: a facet of the package. It is written once and reads the same under `ensure.not.tape`. */
const tape = defineFacet(({ ensure }) => ({
  shows: (printer: Printer, line: string): void => {
    ensure(printer.lines).toContain(line);
  },
}));

/** The package's fixture: one printer per scenario, with its matchers and facet. A project declares it as `printer: printerFixture()`. */
export const printerFixture = () =>
  packageFixture(() => new Printer(), {
    assertions: { from: "@acme/printer", matchers: printerMatchers, facets: { tape } },
  });
