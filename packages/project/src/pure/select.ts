import { AM1201, AM1202, AM1203, type ProjectDiagnostic } from "./diagnostics";
import type { ScopeIndex } from "./nodes";

/** What `-g` and `-m` ask for. */
export interface NodeSelectionRequest {
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
}

/** The nodes `-g` and `-m` select, and what was wrong with the request. */
export interface NodeSelection {
  /** True when `-g` or `-m` named anything. When false every node is selected. */
  readonly active: boolean;
  /** Ids of the selected nodes: `root`, `back-office`, `back-office/refunds`. */
  readonly selected: ReadonlySet<string>;
  /** AM1201 (unknown group), AM1202 (unknown module), AM1203 (ambiguous suffix); all errors. */
  readonly diagnostics: readonly ProjectDiagnostic[];
}

const normalizeSlashes = (value: string): string => value.replace(/\\/gu, "/");

/** Removes leading and trailing slashes in one linear pass (a regex like `/\/+$/` backtracks on long runs). */
const trimSlashes = (value: string): string => {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "/") {
    start += 1;
  }
  while (end > start && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(start, end);
};

const nonEmpty = (values: readonly string[] | undefined): string[] =>
  (values ?? []).map((value) => normalizeSlashes(value.trim())).filter(Boolean);

/** `group:module[:sub]` or `group/module[/sub]` with a known group, else `undefined`. */
const parseExactSelector = (
  selector: string,
  knownGroups: ReadonlySet<string>
): { readonly group: string; readonly modulePath: string } | undefined => {
  for (const separator of [":", "/"]) {
    if (!selector.includes(separator)) {
      continue;
    }
    const parts = selector
      .split(separator)
      .map((part) => part.trim())
      .filter(Boolean);
    const group = parts[0];
    if (parts.length >= 2 && group && knownGroups.has(group)) {
      const modulePath = trimSlashes(normalizeSlashes(parts.slice(1).join("/")));
      if (modulePath) {
        return { group, modulePath };
      }
    }
  }
  return undefined;
};

/** What AM1201 adds when the value given to `-g` names a module (by id, `group:module` or the end of its id). */
const moduleHint = (given: string, index: ScopeIndex): string => {
  const path = trimSlashes(given.split(":").join("/"));
  const matches = index.groups
    .flatMap((entry) => entry.declaredModulePaths.map((modulePath) => `${entry.group}/${modulePath.join("/")}`))
    .filter((id) => id === path || id.endsWith(`/${path}`));
  return matches.length === 0 ? "" : ` "${given}" is a module, not a group: use ${matches.map((id) => `-m ${id}`).join(" or ")}.`;
};

/**
 * Applies `-g` and `-m`. The matching is the one `Config.resolve` uses for module selection:
 *
 * - `-g back-office` selects that group and all its modules. A group that is not declared is AM1201, which names the
 *   `-m` that was meant when the value is a module.
 * - `-m back-office/refunds` or `-m back-office:refunds` names one module exactly; a
 *   deeper path names a submodule.
 * - `-m refunds` matches a module by the end of its id and must match exactly one, or it is
 *   AM1203 listing the candidates. No match is AM1202.
 * - With both, `-g` narrows where `-m` looks.
 * - A selected module brings its submodules. The root is selected only when nothing was asked for.
 *
 * Unlike `Config.resolve`, a declared group with no modules is a valid `-g`.
 */
export const selectNodes = (index: ScopeIndex, request: NodeSelectionRequest): NodeSelection => {
  const groupFilters = nonEmpty(request.groups);
  const moduleFilters = nonEmpty(request.modules);
  const everyNode = (): Set<string> => {
    const all = new Set<string>(["root"]);
    for (const entry of index.groups) {
      all.add(entry.group);
      for (const path of entry.declaredModulePaths) {
        all.add(`${entry.group}/${path.join("/")}`);
      }
    }
    return all;
  };

  if (groupFilters.length === 0 && moduleFilters.length === 0) {
    return { active: false, selected: everyNode(), diagnostics: [] };
  }

  const diagnostics: ProjectDiagnostic[] = [];
  const declaredGroups = index.groups.map((entry) => entry.group);
  const groupsInScope = new Set<string>();
  if (groupFilters.length === 0) {
    declaredGroups.forEach((group) => groupsInScope.add(group));
  } else {
    for (const group of new Set(groupFilters)) {
      if (declaredGroups.includes(group)) {
        groupsInScope.add(group);
      } else {
        diagnostics.push({
          code: AM1201,
          severity: "error",
          message:
            `Unknown group "${group}" in -g. Available groups: ${declaredGroups.join(", ") || "<none>"}.` +
            moduleHint(group, index),
          node: group,
        });
      }
    }
  }

  const moduleIds = (group: string): string[] =>
    (index.groups.find((entry) => entry.group === group)?.declaredModulePaths ?? []).map(
      (path) => `${group}/${path.join("/")}`
    );
  const optionIds = declaredGroups.filter((group) => groupsInScope.has(group)).flatMap(moduleIds);
  const knownGroups = new Set(optionIds.map((id) => id.split("/")[0] ?? "").filter(Boolean));

  const selected = new Set<string>();

  if (moduleFilters.length > 0) {
    const chosen = new Set<string>();
    for (const filter of moduleFilters) {
      const exact = parseExactSelector(filter, knownGroups);
      if (exact) {
        const wanted = `${exact.group}/${exact.modulePath}`;
        if (optionIds.includes(wanted)) {
          chosen.add(wanted);
        } else {
          diagnostics.push(moduleNotFound(filter, optionIds));
        }
        continue;
      }

      const pathSelector = filter.includes(":") ? filter.split(":").join("/") : filter;
      const matches = optionIds.filter((id) => id.endsWith(`/${pathSelector}`));
      if (matches.length === 0) {
        diagnostics.push(moduleNotFound(filter, optionIds));
      } else if (matches.length > 1) {
        diagnostics.push({
          code: AM1203,
          severity: "error",
          message:
            `Module filter "${filter}" is ambiguous. Candidates: ${matches.join(", ")}. ` +
            `Use "<group>/<module>" or "<group>:<module>" to disambiguate.`,
        });
      } else {
        chosen.add(matches[0] as string);
      }
    }
    for (const id of chosen) {
      selected.add(id);
      for (const candidate of optionIds) {
        if (candidate.startsWith(`${id}/`)) {
          selected.add(candidate);
        }
      }
    }
  } else {
    for (const group of groupsInScope) {
      selected.add(group);
      moduleIds(group).forEach((id) => selected.add(id));
    }
  }

  return { active: true, selected, diagnostics };
};

const moduleNotFound = (filter: string, optionIds: readonly string[]): ProjectDiagnostic => ({
  code: AM1202,
  severity: "error",
  message: `Unknown module "${filter}" in -m. Available modules: ${optionIds.join(", ") || "<none>"}.`,
});
