import React from "react";
import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import CodeBlock from "@theme/CodeBlock";
import Layout from "@theme/Layout";
import ThemedImage from "@theme/ThemedImage";

import CopyCommand from "../components/CopyCommand";
import styles from "./index.module.css";

// The three panes are the Quick start's project: a feature, the step file it needs, and what the standalone
// runtime prints for it (the real output, from running this project). Slice D6 switches them to
// `examples/cafe-guide`, where the snippet check keeps them true.
const FEATURE = `Feature: Ordering at the till

  Scenario: A customer orders two lattes
    When the customer orders 2 latte
    Then the bill is 8

  Scenario: A customer orders an espresso
    When the customer orders 1 espresso
    Then the bill is 3
`;

const STEPS = `import { defineParameterType, defineSuite, slot } from "@autometa/autometa";
import { priceOf } from "./till";

const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

export const root = defineSuite({
  parameterTypes: [drink],
  state: { total: slot<number>() },
});
export const { When, Then } = root;

When(
  "the customer orders {int} {drink}",
  (quantity: number, name: string, { state }) => {
    state.total = quantity * priceOf(name);
  },
);

Then("the bill is {int}", (bill: number, { state, ensure }) => {
  ensure(state.total).toBe(bill);
});
`;

const OUTPUT = `Feature: Ordering at the till
  ✓ Scenario: A customer orders two lattes (7 ms)
  ✓ Scenario: A customer orders an espresso (1 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 13 ms
`;

// Where each runner's setup lives today. Slice D4 moves the pages and updates these.
const HOSTS = [
  { label: "Autometa's runner", note: "recommended: nothing else to install", to: "/docs/getting-started/from-scratch#4-run-the-suite" },
  { label: "Playwright", note: "for UI tests", to: "/docs/getting-started/installation#configure-your-runner" },
  { label: "Vitest", note: "if your team prefers it", to: "/docs/getting-started/installation#configure-your-runner" },
  { label: "Jest", note: "if your team prefers it", to: "/docs/getting-started/installation#configure-your-runner" },
];

export default function Home() {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout title="Gherkin features, run by Autometa" description={siteConfig.tagline}>
      <main className={styles.home}>
        <section className={styles.intro}>
          <h1 className={styles.lockup}>
            <ThemedImage
              alt="Autometa"
              height={40}
              sources={{
                light: useBaseUrl("/img/lockup-light.svg"),
                dark: useBaseUrl("/img/lockup-dark.svg"),
              }}
            />
          </h1>
          <p className={styles.lead}>{siteConfig.tagline}</p>
          <p className={styles.support}>
            Every feature works on Autometa&apos;s own runner first. Playwright is there for UI tests, and Vitest and
            Jest are supported for teams who prefer them.
          </p>
          <CopyCommand command="pnpm add -D @autometa/autometa" />
          <div className={styles.buttons}>
            <Link className={styles.primary} to="/docs/getting-started/intro">
              Start the guide
            </Link>
            <Link className={styles.secondary} to="/docs/reference/configuration">
              Reference
            </Link>
          </div>
        </section>

        <section className={styles.panes} aria-label="An example: a feature, its steps and its output">
          <CodeBlock language="gherkin" title="src/features/ordering.feature">
            {FEATURE}
          </CodeBlock>
          <CodeBlock language="ts" title="src/suite.ts">
            {STEPS}
          </CodeBlock>
          <CodeBlock language="text" title="Output">
            {OUTPUT}
          </CodeBlock>
        </section>

        <section className={styles.hosts} aria-label="Hosts">
          <h2 className={styles.hostsTitle}>The same features, wherever they run</h2>
          <ul className={styles.hostList}>
            {HOSTS.map(({ label, note, to }) => (
              <li key={label}>
                <Link to={to} className={styles.host}>
                  <span className={styles.hostName}>{label}</span>
                  <span className={styles.hostNote}>{note}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.report} aria-label="The report">
          <Link to="/docs/reference/report" className={styles.reportLink}>
            <img
              src={useBaseUrl("/img/report-failing-scenario.png")}
              alt="The Autometa report showing a failing scenario, with the step that failed and the response it received"
              width="1440"
              height="900"
              loading="lazy"
            />
          </Link>
          <p className={styles.reportCaption}>
            A failing scenario in the <Link to="/docs/reference/report">Autometa report</Link>: the step that failed, and
            the evidence.
          </p>
        </section>
      </main>
    </Layout>
  );
}
