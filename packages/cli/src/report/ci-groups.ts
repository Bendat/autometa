import { isAbsolute, relative, resolve } from "node:path";

import type { CiGroupsInput } from "@autometa/config";
import { redact } from "@autometa/env";
import { formatDuration, type WrittenScenario } from "@autometa/messages/terminal";
import type { ScenarioView, ViewAttempt, ViewLocation } from "@autometa/messages/view";

/** A CI whose logs fold: GitHub Actions, GitLab CI or Azure Pipelines. */
export type CiProvider = Exclude<CiGroupsInput, "auto" | "off">;

/** How the groups are written: the provider, and what of the environment its lines name. */
export interface CiGroupsOptions {
  readonly provider: CiProvider;
  /** `GITHUB_WORKSPACE` is read from it. Defaults to the process's environment. */
  readonly env?: NodeJS.ProcessEnv;
  /** The time in milliseconds, which GitLab's section markers carry. */
  readonly now?: () => number;
}

/** A failure as an annotation shows it, already masked. */
interface Annotation {
  readonly title: string;
  readonly message: string;
  readonly location?: ViewLocation;
}

/** A provider's syntax: the line that opens a group, the line that closes it, and the line that annotates a failure. */
interface Provider {
  open(title: string, id: string, seconds: number): string;
  close(id: string, seconds: number): string;
  /** Absent when the provider has no annotation: the failed scenario's lines are left as they are. */
  annotate?(annotation: Annotation, env: NodeJS.ProcessEnv, root: string | undefined): string;
}

/** GitHub reads a workflow command's data up to the line's end, so line ends and `%` are written as codes. */
const data = (text: string): string => text.replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");

/** A property ends at `,` and the list of properties at `::`. */
const property = (text: string): string => data(text).replace(/:/gu, "%3A").replace(/,/gu, "%2C");

/** GitHub places an annotation by a path from the repository, which may be above the project. */
const fromWorkspace = (file: string, env: NodeJS.ProcessEnv, root: string | undefined): string => {
  const workspace = env["GITHUB_WORKSPACE"];
  if (!workspace || root === undefined) {
    return file;
  }
  const path = relative(workspace, resolve(root, file)).replace(/\\/gu, "/");
  // The folders above the project come from the root as it is on disk, which nothing has masked yet.
  return path.startsWith("../") || isAbsolute(path) ? file : redact(path);
};

const PROVIDERS: Readonly<Record<CiProvider, Provider>> = {
  github: {
    open: (title) => `::group::${data(title)}`,
    close: () => "::endgroup::",
    annotate: ({ title, message, location }, env, root) => {
      const place = location
        ? [`file=${property(fromWorkspace(location.file, env, root))}`, `line=${location.line}`]
        : [];
      return `::error ${[...place, `title=${property(title)}`].join(",")}::${data(message)}`;
    },
  },
  gitlab: {
    open: (title, id, seconds) => `\u001b[0Ksection_start:${seconds}:${id}[collapsed=true]\r\u001b[0K${title}`,
    close: (id, seconds) => `\u001b[0Ksection_end:${seconds}:${id}\r\u001b[0K`,
  },
  azure: {
    open: (title) => `##[group]${title}`,
    close: () => "##[endgroup]",
  },
};

const isTrue = (value: string | undefined): boolean => value?.toLowerCase() === "true";

/** The provider a setting and the environment name; `undefined` for a run that writes the plain report. */
export function resolveCiProvider(setting: CiGroupsInput | undefined, env: NodeJS.ProcessEnv): CiProvider | undefined {
  if (setting === "off") {
    return undefined;
  }
  if (setting !== undefined && setting !== "auto") {
    return setting;
  }
  if (isTrue(env["GITHUB_ACTIONS"])) {
    return "github";
  }
  if (isTrue(env["GITLAB_CI"])) {
    return "gitlab";
  }
  return isTrue(env["TF_BUILD"]) ? "azure" : undefined;
}

/** `<feature> › <scenario>`, with a row's values, which alone tell the rows of an outline apart. On one line. */
const nameOf = (view: ScenarioView): string => {
  const values = Object.entries(view.example?.values ?? {}).map(([name, value]) => `${name}: ${value}`);
  const row = values.length > 0 ? ` [${values.join(" · ")}]` : "";
  return redact(`${view.feature.name} › ${view.name}${row}`).replace(/[\r\n]+/gu, " ");
};

/** Where a scenario failed: the step's line in the feature, else where its error was thrown, else the scenario's line. */
const annotationOf = (view: ScenarioView, attempt: ViewAttempt | undefined): Annotation => {
  const item = attempt?.items.find((each) => each.status === "failed");
  const error = item?.error ?? attempt?.error;
  const location = item?.location ?? error?.location ?? view.location;
  const message = error ? `${error.name}: ${error.message}` : `The scenario ended ${attempt?.status ?? "failed"}.`;
  return { title: nameOf(view), message: redact(message), ...(location ? { location } : {}) };
};

/**
 * What the terminal report calls around each scenario in CI (D-223): a passed one is folded into a group of its own, and
 * one that failed stays open, with an annotation after it where the provider has one. A scenario is written in one
 * synchronous call, so a group holds that scenario's lines and no other's, with workers too.
 */
export function ciGroupsAround(
  options: CiGroupsOptions & { readonly write: (line: string) => void; readonly root?: string }
): (scenario: WrittenScenario) => (() => void) | undefined {
  const { write, root } = options;
  const provider = PROVIDERS[options.provider];
  const env = options.env ?? process.env;
  const seconds = (): number => Math.floor((options.now ?? Date.now)() / 1000);
  let sections = 0;

  return ({ view, status, attempt }) => {
    if (status === "passed") {
      sections += 1;
      const id = `autometa_scenario_${sections}`;
      const took = attempt?.durationMs ? ` (${formatDuration(attempt.durationMs)})` : "";
      write(provider.open(`✓ ${nameOf(view)}${took}`, id, seconds()));
      return () => write(provider.close(id, seconds()));
    }
    const { annotate } = provider;
    if (!annotate || status === "skipped" || status === "pending" || status === "running" || status === "held") {
      return undefined;
    }
    return () => write(annotate(annotationOf(view, attempt), env, root));
  };
}
