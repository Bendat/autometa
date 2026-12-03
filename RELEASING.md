# Releasing

Packages are versioned with [changesets](https://github.com/changesets/changesets) and published from CI.

- Add a changeset (`pnpm changesets`) to any PR that changes a published package.
- On every push to `main`, the [Release PR workflow](.github/workflows/release-pr.yaml) opens or updates a
  "release packages" PR that applies the pending changesets.
- Merging that PR publishes the bumped packages to npm using the `NPM_TOKEN` repository secret.

The repository is currently in changesets pre mode (`.changeset/pre.json`) with the `rc` tag, so releases are
`x.y.z-rc.N` prereleases and are meant to be installed via the `rc` dist-tag.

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
| `packages` | (all)   | Optional comma-separated package names, e.g. `@autometa/cli,@autometa/core`.                                                                   |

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
