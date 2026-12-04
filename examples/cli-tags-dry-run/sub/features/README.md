This folder exists for the project-discovery playbook (`integration/project-discovery.test.ts`).
Running `autometa run` from `sub/` finds the config in the parent folder, and because `sub/features`
exists, the run also prints the temporary AM1006 warning.
