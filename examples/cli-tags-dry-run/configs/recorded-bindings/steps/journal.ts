import { appendFileSync } from "node:fs";

/** Records which definition ran, in the file the playbook names with PLAYBOOK_JOURNAL. */
export const journal = (entry: string): void => {
  const file = process.env.PLAYBOOK_JOURNAL;
  if (file) {
    appendFileSync(file, `${entry}\n`);
  }
};
