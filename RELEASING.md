# Releasing

Packages are versioned with [changesets](https://github.com/changesets/changesets) and published from CI.

- Add a changeset (`pnpm changesets`) to any PR that changes a published package.
- On every push to `main`, the [Release PR workflow](.github/workflows/release-pr.yaml) opens or updates a
  "release packages" PR that applies the pending changesets.
- Merging that PR publishes the bumped packages to npm using the `NPM_TOKEN` repository secret.

The repository is currently in changesets pre mode (`.changeset/pre.json`) with the `rc` tag, so releases are
`x.y.z-rc.N` prereleases and are meant to be installed via the `rc` dist-tag.

## Provenance and package metadata

Publishing runs with npm provenance (`NPM_CONFIG_PROVENANCE: true`), so each published version links to the
workflow run and commit that built it. npm only accepts a provenance publish when the package's
`repository.url` matches this repository; otherwise it rejects the publish with `E422 ... Failed to validate
repository information`. Every published package therefore declares:

```json
"repository": {
  "type": "git",
  "url": "git+https://github.com/Bendat/autometa.git",
  "directory": "packages/<folder>"
}
```

Give a new package the same field, with its own folder in `directory`. The publish script
([`scripts/changeset-publish-ci.mjs`](scripts/changeset-publish-ci.mjs)) checks every package before
publishing anything and fails the run, with nothing published, if one is missing or points elsewhere.

After publishing, the script confirms that each new version carries the `rc` dist-tag and that `latest` did
not move. The registry often serves the previous dist-tags for a short while after a publish, so the check
retries with backoff (about two minutes in all) before it reports an error. It then creates a
`<name>@<version>` git tag for each version this run published, and only those: private workspace packages
(examples, tooling, the docs site) are never tagged. The workflow pushes the tags.

## Retrying a failed publish

The publish job runs when a push to `main` changes a package's `package.json` or `CHANGELOG.md` and no
changesets are pending. Versions that are already on npm are skipped, so a publish that failed part-way is
retried by merging the fix to `main` **without a changeset**: the fix touches `package.json`, and the job
publishes whatever is still missing. A manual run of the workflow updates the release PR but never publishes.

## Repairing npm dist-tags

If a dist-tag ends up pointing at the wrong version (for example `rc` lagging behind the newest
`-rc.N` release, or a prerelease landing on `latest`), run the
[Repair npm dist-tags workflow](.github/workflows/repair-dist-tags.yaml) from the Actions tab
(**Run workflow**). It is manual only and never runs on its own.

| Input      | Default | Meaning                                                                                                                                         |
| ---------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `tag`      | `rc`    | Dist-tag to repair. It is also the prerelease id: `rc` is pointed at the highest published `-rc.N` version of each package.                     |
| `dry_run`  | `true`  | Only print the plan. Leave it on first and check the table in the run summary.                                                                  |
| `latest`   | `keep`  | `keep` leaves `latest` alone. `highest-stable` points `latest` at the highest stable version; packages with no stable release are left as is. |
| `packages` | (all)   | Optional comma-separated package names, e.g. `@autometa/cli,@autometa/autometa`.                                                                   |

The workflow always runs a dry-run plan first. When `dry_run` is off, a second job verifies the token with
`npm whoami` and then runs `npm dist-tag add` for each planned change. A tag is never moved to an older
version than it currently points at.

The same logic is available locally as a read-only check:

```sh
node scripts/repair-dist-tags.mjs --dry-run [--tag rc] [--latest keep|highest-stable] [--packages a,b]
```

Writing tags from a local machine usually fails with `E403` when the packages require two-factor
authentication, which is why the workflow exists.

### `NPM_TOKEN` requirements

Dist-tag writes use the same `NPM_TOKEN` secret as publishing. It must be an npm **granular access token**
that:

- has **read and write** permission on the `@autometa` packages (or the `@autometa` scope), and
- is allowed to **bypass two-factor authentication** for writes.

Session tokens created by `npm login`, and granular tokens without 2FA bypass, are rejected with `E403` on
dist-tag changes. Granular tokens also expire, so if the workflow (or publishing) starts failing
authentication, generate a new token and update the `NPM_TOKEN` repository secret.
