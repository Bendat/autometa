import type { Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";

/** Prints what Playwright's own reports are made of: each step under the steps it is in, each result and its attachments. */
export default class StepsReporter implements Reporter {
  printsToStdio(): boolean {
    return true;
  }

  onStepEnd(test: TestCase, _result: TestResult, step: TestStep): void {
    const titles: string[] = [];
    for (let at: TestStep | undefined = step; at !== undefined; at = at.parent) {
      titles.unshift(at.title);
    }
    console.log(`STEP [${test.title}] ${titles.join(" > ")}`);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    console.log(`RESULT [${test.title}] ${result.status} ${(result.error?.message ?? "").replace(/\s+/gu, " ").slice(0, 600)}`);
    for (const attachment of result.attachments) {
      console.log(`ATTACHMENT [${test.title}] ${attachment.name} ${attachment.contentType}`);
    }
  }
}
