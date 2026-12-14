import React from "react";
import Link from "@docusaurus/Link";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Layout from "@theme/Layout";

import styles from "./index.module.css";

export default function Home() {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout title={siteConfig.title} description={siteConfig.tagline}>
      <main className={styles.home}>
        <h1>{siteConfig.title}</h1>
        <p className={styles.tagline}>{siteConfig.tagline}</p>
        <pre className={styles.install}>
          <code>pnpm add -D @autometa/autometa</code>
        </pre>
        <div className={styles.buttons}>
          <Link className="button button--primary button--lg" to="/docs/guide/getting-started">
            Get started
          </Link>
          <Link className="button button--secondary button--lg" to="/docs/reference/technical/configuration">
            Reference
          </Link>
        </div>
      </main>
    </Layout>
  );
}
