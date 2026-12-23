/**
 * The host versions each project of `verify-consumer-install.mjs` installs and runs a feature with. Every major a
 * published peer range claims is in here; `peer-majors.spec.ts` holds the two together.
 *
 * `vitest` and `jest` are what the project lists. `vite` is not listed by a project (Vitest brings it), so it is
 * pinned with an override. The script checks after each install that these majors are the ones installed.
 */
/** @type {Readonly<Record<string, { readonly vitest?: string; readonly vite?: string; readonly jest?: string }>>} */
export const PROVED_VERSIONS = {
  vitest: { vitest: "^3.2.0", vite: "^6.0.0" },
  /** The lower bound of the `vitest` peer range. */
  "vitest-floor": { vitest: "1.0.0", vite: "^5.0.0" },
  "vitest-2": { vitest: "^2.0.0", vite: "^5.0.0" },
  /** The Vitest line the workspace develops on. */
  "vitest-current": { vitest: "^4.1.0", vite: "^7.0.0" },
  jest: { jest: "^29.7.0" },
  "jest-30": { jest: "^30.0.0" },
};
