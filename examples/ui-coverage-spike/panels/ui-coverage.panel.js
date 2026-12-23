// THROWAWAY spike: UI coverage as report panels, through the report's own panel API (PANEL_API_VERSION 1), with no
// change to @autometa/report.
//
// - Run level, "Routes & controls": the document `tools/compute.ts` wrote. The report only reads `--coverage` documents
//   of the OpenAPI shape today, so the spike bundles its document into the panel (a JSON import, which the report's
//   esbuild bundling allows). The design's ask is a `kind` field and a reader per kind (Q-nn).
// - Group level, the same, cut to the group's scenarios.
// - Scenario level, "UI": read straight from the run's attachments (the records), so it needs no document at all.
import doc from "../reports/fern-and-pot.ui-coverage.json";

const MEDIA_TYPE = "application/vnd.autometa.ui-observations+json";
const STATE_MARK = { exercised: "●", "setup-only": "◐", "not-exercised": "○", visited: "●", "not-visited": "○" };

export default {
  apiVersion: 1,
  register(api) {
    const { h } = api;

    const pct = (m) => `${m.covered}/${m.total}${m.percent === null ? "" : ` (${m.percent}%)`}`;
    const scenarioKey = (scenarios, ref) => scenarios.find((s) => s.name === ref.name && (!ref.uri || s.uri === ref.uri))?.key;
    const scenarioLinks = (context, refs) =>
      refs.map((ref, i) => {
        const key = scenarioKey(context.scenarios, ref);
        return h("span", { key: i }, i > 0 ? "; " : "", key ? h("a", { href: `#/s/${key}` }, ref.name) : ref.name);
      });

    // Cut the document to some scenarios: a group's. A control counts as exercised only if one of them exercised it.
    const cut = (context) => {
      const mine = new Set(context.scenarios.map((s) => `${s.uri}#${s.name}`));
      const ours = (refs) => refs.filter((r) => mine.has(`${r.uri}#${r.name}`));
      const controls = (list) => list.map((c) => ({ ...c, scenarios: ours(c.scenarios), state: ours(c.scenarios).length ? c.state : "not-exercised" }));
      return {
        routes: doc.routes
          .map((r) => ({ ...r, scenarios: ours(r.scenarios), controls: controls(r.controls) }))
          .map((r) => ({ ...r, state: r.scenarios.length ? "visited" : "not-visited" })),
        shared: doc.shared.map((s) => ({ ...s, controls: controls(s.controls) })),
      };
    };

    const controlRows = (context, list) =>
      h(
        "ul",
        { style: { listStyle: "none", margin: "4px 0 8px 16px", padding: 0 } },
        list.map((c, i) =>
          h(
            "li",
            { key: i, title: c.steps.join("\n") },
            `${STATE_MARK[c.state]} ${c.role} "${c.name}"${c.instances > 1 ? ` ×${c.instances}` : ""}`,
            c.actions.length ? ` (${c.actions.join(", ")})` : "",
            c.state === "setup-only" ? " · only in a Given" : "",
            c.scenarios.length ? h("small", null, " · ", ...scenarioLinks(context, c.scenarios)) : null
          )
        )
      );

    const RouteTable = ({ context, view }) => {
      const [open, setOpen] = api.hooks.useState(null);
      return h(
        "div",
        null,
        h(
          "table",
          { style: { width: "100%", borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, ["Route", "State", "Controls exercised", "Scenarios"].map((t) => h("th", { key: t, style: { textAlign: "left" } }, t)))),
          h(
            "tbody",
            null,
            view.routes.map((r) => {
              const used = r.controls.filter((c) => c.state !== "not-exercised").length;
              return [
                h(
                  "tr",
                  { key: r.id, onClick: () => setOpen(open === r.id ? null : r.id), style: { cursor: "pointer" } },
                  h("td", null, h("code", null, r.path), r.title ? ` ${r.title}` : ""),
                  h("td", null, `${STATE_MARK[r.state]} ${r.state}${r.reachedOnlyAsSetup ? " (setup only)" : ""}`),
                  h("td", null, r.controls.length ? `${used}/${r.controls.length}` : "-"),
                  h("td", null, String(r.scenarios.length))
                ),
                open === r.id ? h("tr", { key: `${r.id}-open` }, h("td", { colSpan: 4 }, controlRows(context, r.controls))) : null,
              ];
            })
          )
        ),
        view.shared.map((s) =>
          h("div", { key: s.region }, h("h4", null, `Shared: ${s.region}`, h("small", null, " (counted once for the site)")), controlRows(context, s.controls))
        )
      );
    };

    api.registerPanel({
      id: "ui-routes",
      level: "run",
      // Named for what it measures (Q-182 (c)), not "Coverage".
      title: "Routes & controls",
      order: 11,
      badge: () => `${doc.measures.routes.percent}%`,
      render: (context) =>
        h(
          "section",
          null,
          h(
            "p",
            null,
            `Routes visited ${pct(doc.measures.routes)} of the ${doc.model.routes} declared in ${doc.model.source}. `,
            `Controls exercised ${pct(doc.measures.controls)}; as the subject of a When or Then ${pct(doc.measures.controlsAsSubject)}. `,
            h("small", null, "Controls are counted against what the run saw on the routes it visited, not a declared list.")
          ),
          h(RouteTable, { context, view: doc }),
          doc.findings.length
            ? h(
                "div",
                null,
                h("h4", null, "Findings"),
                h(
                  "ul",
                  null,
                  doc.findings.map((f, i) =>
                    h("li", { key: i }, `${f.kind}: `, h("code", null, f.url ?? f.route), " · ", ...scenarioLinks(context, f.scenarios))
                  )
                )
              )
            : null
        ),
    });

    api.registerPanel({
      id: "ui-routes",
      level: "node",
      title: "Routes & controls",
      order: 11,
      render: (context) => {
        const view = cut(context);
        const visited = view.routes.filter((r) => r.state === "visited").length;
        return h(
          "section",
          null,
          h("p", null, `This area's scenarios visit ${visited} of ${view.routes.length} declared routes.`),
          h(RouteTable, { context, view: { ...view, routes: view.routes.filter((r) => r.state === "visited") } })
        );
      },
    });

    api.registerPanel({
      id: "ui-steps",
      level: "scenario",
      title: "UI",
      order: 11,
      when: (context) => records(context).length > 0,
      badge: (context) => records(context).reduce((n, r) => n + r.actions.length, 0),
      render: (context) =>
        h(
          "ol",
          null,
          records(context).map((r, i) =>
            h(
              "li",
              { key: i },
              h("strong", null, `${r.step.keyword.trim()} ${r.step.text}`),
              h(
                "ul",
                null,
                ...r.views.map((v, j) => h("li", { key: `v${j}` }, `viewed `, h("code", null, v.url), ` (${v.how})`)),
                ...r.actions.map((a, j) => h("li", { key: `a${j}` }, `${a.action} ${a.role} "${a.name}" on `, h("code", null, a.url)))
              )
            )
          )
        ),
    });

    function records(context) {
      const s = context.scenario;
      const ids = [...s.attachments, ...s.steps.flatMap((st) => st.attachments), ...s.hooks.flatMap((hk) => hk.attachments)];
      return ids
        .map((id) => context.run.attachments[id])
        .filter((a) => a && a.mediaType === MEDIA_TYPE)
        .map((a) => JSON.parse(a.base64 ? atob(a.body) : a.body));
    }
  },
};
