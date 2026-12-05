import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
