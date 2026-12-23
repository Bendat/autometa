import React from "react";
import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Layout from "@theme/Layout";
import MDXContent from "@theme/MDXContent";
import ThemedImage from "@theme/ThemedImage";

import CopyCommand from "../components/CopyCommand";
// The three panes: a feature of `examples/cafe-guide`, its steps and what a run of it prints. They are a Markdown file so
// that the check of the guide's code blocks keeps them what the example has (`pnpm docs:snippets`).
import Panes from "../components/landing/panes.mdx";
import styles from "./index.module.css";

// Where each runner's setup lives. These are pages, not redirect addresses.
const HOSTS = [
  { label: "Autometa's runner", note: "recommended: nothing else to install", to: "/docs/guide/quick-start#run-it" },
  { label: "Playwright", note: "for UI tests", to: "/docs/how-to/running/playwright" },
  { label: "Vitest", note: "if your team prefers it", to: "/docs/how-to/running/vitest" },
  { label: "Jest", note: "if your team prefers it", to: "/docs/how-to/running/jest" },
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
            <Link className={styles.primary} to="/docs/guide/what-autometa-is">
              Start the guide
            </Link>
            <Link className={styles.secondary} to="/docs/reference/api/packages-and-imports">
              Reference
            </Link>
          </div>
        </section>

        <section className={styles.panes} aria-label="An example: a feature, its steps and its output">
          <MDXContent>
            <Panes />
          </MDXContent>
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
          <Link to="/docs/reference/technical/report" className={styles.reportLink}>
            <img
              src={useBaseUrl("/img/report-failing-scenario.png")}
              alt="The Autometa report showing a failing scenario, with the step that failed and the response it received"
              width="1440"
              height="900"
              loading="lazy"
            />
          </Link>
          <p className={styles.reportCaption}>
            A failing scenario in the <Link to="/docs/reference/technical/report">Autometa report</Link>: the step that failed, and
            the evidence.
          </p>
        </section>
      </main>
    </Layout>
  );
}
