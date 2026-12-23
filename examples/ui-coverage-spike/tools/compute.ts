// THROWAWAY spike: the UI counterpart of `autometa coverage openapi`. Reads run streams and a declared route manifest,
// writes `<model>.ui-coverage.json` and `.md`. Like the OpenAPI command, the report never computes this: it reads the doc.
//
//   node tools/compute.ts reports/run.ndjson ui.routes.json reports
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MEDIA_TYPE = "application/vnd.autometa.ui-observations+json";

type StepType = "context" | "action" | "outcome" | string;
interface Element { role: string; name: string; region?: string; count?: number }
interface UiRecord {
  version: 1;
  step: { keyword: string; text: string; type: StepType };
  views: { url: string; title: string; how: string }[];
  actions: { action: string; role: string; name: string; region?: string; url: string }[];
  present: { url: string; elements: (Element & { count: number })[] }[];
}
interface Manifest { name: string; routes: { id: string; path: string; title?: string; tags?: string[] }[] }
interface ScenarioRef { name: string; uri?: string }

const [streamPath, manifestPath, outDir = "reports"] = process.argv.slice(2);
if (!streamPath || !manifestPath) throw new Error("usage: compute.ts <run.ndjson> <routes.json> [out]");

// ---- 1. Read the stream: every UI record, with the scenario it was made in (attachment -> test case -> pickle).
const pickles = new Map<string, ScenarioRef>();
const testCases = new Map<string, string>();
const started = new Map<string, string>();
const raw: { record: UiRecord; startedId: string }[] = [];
for (const line of readFileSync(streamPath, "utf8").split("\n")) {
  if (!line.trim()) continue;
  const e = JSON.parse(line);
  if (e.pickle) pickles.set(e.pickle.id, { name: e.pickle.name, uri: e.pickle.uri });
  else if (e.testCase) testCases.set(e.testCase.id, e.testCase.pickleId);
  else if (e.testCaseStarted) started.set(e.testCaseStarted.id, e.testCaseStarted.testCaseId);
  else if (e.attachment?.mediaType === MEDIA_TYPE) {
    const body = e.attachment.contentEncoding === "BASE64" ? Buffer.from(e.attachment.body, "base64").toString("utf8") : e.attachment.body;
    raw.push({ record: JSON.parse(body), startedId: e.attachment.testCaseStartedId });
  }
}
const observations = raw.map(({ record, startedId }) => ({
  record,
  scenario: pickles.get(testCases.get(started.get(startedId) ?? "") ?? "") ?? { name: "(unknown)" },
}));

// ---- 2. The declared model: route templates, the most specific first (fewer parameters, then longer).
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
const templates = manifest.routes
  .map((route) => ({
    ...route,
    regex: new RegExp(`^${route.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\?:[A-Za-z]+/g, "[^/]+")}/?$`),
    params: (route.path.match(/:[A-Za-z]+/g) ?? []).length,
  }))
  .sort((a, b) => a.params - b.params || b.path.length - a.path.length);
const routeOf = (url: string) => templates.find((t) => t.regex.test(url.split("#")[0] ?? url));

// ---- 3. Fold: routes visited, controls present and exercised, each with who did it.
interface Touch { scenarios: Map<string, ScenarioRef>; steps: Set<string>; asSetupOnly: boolean }
const touch = (): Touch => ({ scenarios: new Map(), steps: new Set(), asSetupOnly: true });
const note = (t: Touch, scenario: ScenarioRef, step: UiRecord["step"]) => {
  t.scenarios.set(`${scenario.uri}#${scenario.name}`, scenario);
  t.steps.add(`${step.keyword.trim()} ${step.text}`);
  if (step.type !== "context") t.asSetupOnly = false;
};

const visited = new Map<string, Touch & { urls: Set<string> }>(); // by route id
const undeclared = new Map<string, Touch>(); // by url
const controls = new Map<string, Map<string, { role: string; name: string; maxCount: number; exercised?: Touch & { actions: Set<string> } }>>();
const controlKey = (e: Element) => `${e.role} "${e.name}"`;
// Where a control is counted: its shared landmark when it has one (once for the whole site), else its route.
const scopeOf = (e: Element, url: string): string | undefined => (e.region ? `shared:${e.region}` : routeOf(url)?.id);

for (const { record, scenario } of observations) {
  const urls = new Set([...record.views.map((v) => v.url), ...record.actions.map((a) => a.url), ...record.present.map((p) => p.url)]);
  for (const url of record.views.map((v) => v.url)) {
    const route = routeOf(url);
    if (route) {
      const t = visited.get(route.id) ?? { ...touch(), urls: new Set<string>() };
      t.urls.add(url);
      note(t, scenario, record.step);
      visited.set(route.id, t);
    } else {
      const t = undeclared.get(url) ?? touch();
      note(t, scenario, record.step);
      undeclared.set(url, t);
    }
  }
  for (const { url, elements } of record.present) {
    for (const e of elements) {
      const scope = scopeOf(e, url);
      if (!scope) continue;
      const onRoute = controls.get(scope) ?? new Map();
      controls.set(scope, onRoute);
      const seen = onRoute.get(controlKey(e)) ?? { role: e.role, name: e.name, maxCount: 0 };
      seen.maxCount = Math.max(seen.maxCount, e.count);
      onRoute.set(controlKey(e), seen);
    }
  }
  for (const action of record.actions) {
    const scope = scopeOf(action, action.url);
    if (!scope) continue;
    const onRoute = controls.get(scope) ?? new Map();
    controls.set(scope, onRoute);
    const seen = onRoute.get(controlKey(action)) ?? { role: action.role, name: action.name, maxCount: 1 };
    seen.exercised ??= { ...touch(), actions: new Set<string>() };
    seen.exercised.actions.add(action.action);
    note(seen.exercised, scenario, record.step);
    onRoute.set(controlKey(action), seen);
  }
  void urls;
}

// ---- 4. The document. Same conventions as the OpenAPI coverage doc: measures, items, findings; scenarios named in findings.
const measure = (covered: number, total: number) => ({ covered, total, percent: total === 0 ? null : Math.round((covered / total) * 1000) / 10 });
const refs = (t: Touch) => [...t.scenarios.values()];

const controlsOf = (scope: string) =>
  [...(controls.get(scope)?.values() ?? [])]
    .map((c) => ({
      role: c.role,
      name: c.name,
      instances: c.maxCount,
      state: c.exercised ? (c.exercised.asSetupOnly ? "setup-only" : "exercised") : "not-exercised",
      actions: c.exercised ? [...c.exercised.actions] : [],
      scenarios: c.exercised ? refs(c.exercised) : [],
      steps: c.exercised ? [...c.exercised.steps] : [],
    }))
    .sort((a, b) => a.state.localeCompare(b.state) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));

const routes = manifest.routes.map((route) => {
  const t = visited.get(route.id);
  const onRoute = controlsOf(route.id);
  // A route is only setup when it was opened in a Given and nothing on it was the subject of a When or Then.
  const onlySetup = (t?.asSetupOnly ?? false) && !onRoute.some((c) => c.state === "exercised");
  return {
    id: route.id,
    path: route.path,
    title: route.title,
    tags: route.tags ?? [],
    state: t ? "visited" : "not-visited",
    scenarios: t ? refs(t) : [],
    reachedOnlyAsSetup: onlySetup,
    controls: onRoute,
  };
});
const shared = [...controls.keys()]
  .filter((k) => k.startsWith("shared:"))
  .map((k) => ({ region: k.slice("shared:".length), controls: controlsOf(k) }));

const allControls = [...routes.flatMap((r) => r.controls), ...shared.flatMap((s) => s.controls)];
const doc = {
  version: 1,
  // What this document measures: the report names its panel after this (Q-182 (c)).
  kind: "ui-routes",
  model: { name: manifest.name, source: manifestPath, routes: manifest.routes.length },
  inputs: { records: observations.length, scenarios: new Set(observations.map((o) => `${o.scenario.uri}#${o.scenario.name}`)).size },
  measures: {
    routes: measure(routes.filter((r) => r.state === "visited").length, routes.length),
    // The denominator is what the run saw on visited routes: observed, not declared, and the doc says so.
    controls: { ...measure(allControls.filter((c) => c.state !== "not-exercised").length, allControls.length), denominator: "observed" },
    controlsAsSubject: measure(allControls.filter((c) => c.state === "exercised").length, allControls.length),
  },
  routes,
  shared,
  findings: [
    ...[...undeclared].map(([url, t]) => ({ kind: "undeclared-route", url, scenarios: refs(t), steps: [...t.steps] })),
    ...routes.filter((r) => r.state === "visited" && r.reachedOnlyAsSetup).map((r) => ({ kind: "route-only-as-setup", route: r.id, scenarios: r.scenarios })),
  ],
};

mkdirSync(outDir, { recursive: true });
const jsonPath = join(outDir, `${manifest.name}.ui-coverage.json`);
writeFileSync(jsonPath, `${JSON.stringify(doc, null, 2)}\n`);

// ---- 5. Markdown, for a PR comment or a CI summary.
const pct = (m: { percent: number | null; covered: number; total: number }) => `${m.covered}/${m.total} (${m.percent ?? "-"}%)`;
const md = [
  `# UI coverage: ${manifest.name}`,
  "",
  `Routes visited: ${pct(doc.measures.routes)}. Controls exercised on visited routes: ${pct(doc.measures.controls)} (observed denominator); as the subject of a When or Then: ${pct(doc.measures.controlsAsSubject)}.`,
  "",
  "| Route | State | Controls exercised | Scenarios |",
  "|---|---|---|---|",
  ...routes.map((r) => `| \`${r.path}\` | ${r.state}${r.reachedOnlyAsSetup ? " (setup only)" : ""} | ${r.controls.filter((c) => c.state !== "not-exercised").length}/${r.controls.length} | ${r.scenarios.length} |`),
  "",
  ...shared.map((s) => `| shared: ${s.region} | - | ${s.controls.filter((c) => c.state !== "not-exercised").length}/${s.controls.length} | - |`),
  "",
  "## Findings",
  ...doc.findings.map((f) => `- ${f.kind}: ${"url" in f ? `\`${f.url}\`` : f.route} (${f.scenarios.map((s) => s.name).join("; ")})`),
  "",
  "## Not exercised",
  ...routes.filter((r) => r.state === "visited").flatMap((r) => r.controls.filter((c) => c.state === "not-exercised").map((c) => `- \`${r.path}\`: ${c.role} "${c.name}"${c.instances > 1 ? ` x${c.instances}` : ""}`)),
  ...shared.flatMap((s) => s.controls.filter((c) => c.state === "not-exercised").map((c) => `- shared ${s.region}: ${c.role} "${c.name}"`)),
].join("\n");
writeFileSync(join(outDir, `${manifest.name}.ui-coverage.md`), `${md}\n`);
console.log(`wrote ${jsonPath}`);
console.log(md.split("\n").slice(0, 14).join("\n"));
