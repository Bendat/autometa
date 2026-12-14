import { defineConfig } from "@autometa/autometa";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features/**/*.feature"],
      // The root, then each group's node (its modules are declared there), then each group's own steps.
      steps: [
        "src/suite.ts",
        "src/groups/**/node.ts",
        "src/groups/**/autometa.steps.ts",
      ],
    },
    // `autometa-report` adds this panel (an "Owners" tab, built from the @owner: tags) to the report.
    reporting: { report: { panels: ["report/owners.panel.ts"] } },
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: ["steps/**/*.steps.ts"],
      },
      groups: {
        "brew-buddy": {
          root: "src/groups/brew-buddy",
          modules: ["menu", "orders"],
        },
        backoffice: {
          root: "src/groups/backoffice",
          modules: [
            "reports",
            {
              name: "orders",
              submodules: ["cancellations"],
            },
          ],
        },
      },
    },
  },
  environments: {
    hoisted: {
      roots: {
        // Hoisted features + hoisted steps only (no grouped step roots)
        features: ["src/features/**/*.feature"],
        steps: ["src/hoisted/steps.ts"],
      },
      // Keep groups as a registry if desired, but do not expand anything.
      modules: {
        groups: {
          "brew-buddy": {
            root: "src/groups/brew-buddy",
            modules: ["menu", "orders"],
          },
          backoffice: {
            root: "src/groups/backoffice",
            modules: ["reports", "orders"],
          },
        },
      },
    },
  },
});
