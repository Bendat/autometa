// Claim 27 (U1): the world has `run` (the run's id and the worker's number, read-only, on every world) and `unique` (integers and
// ids, on a scenario's world only). Both names are reserved: a fixture of either is a compile error.
import type { Assert, Equal } from './schema';
import { fixture, type RunInfo, type Unique } from '@autometa/suite-tree';
import { root, Before, Given } from './suite';

// ---- `run` is on a step's world and on a fixture's, whatever its scope
Given('a step', ({ run, unique }) => {
  type _run = Assert<Equal<typeof run, RunInfo>>;
  type _id = Assert<Equal<typeof run.id, string>>;
  type _worker = Assert<Equal<typeof run.worker, number>>;
  type _unique = Assert<Equal<typeof unique, Unique>>;
  const order: string = unique.id('order');
  const number: number = unique.int('order');
  const next: string = unique.id();
  void order; void number; void next;
  // @ts-expect-error  the run's identity is read-only
  run.id = 'other';
  // @ts-expect-error  a name is a text
  unique.id(5);
});
Before(({ unique }) => { void unique.int(); });

const ofRun = root.group('run-identity', {
  fixtures() {
    return {
      forRun: fixture(({ run }) => ({ started: run.id }), { scope: 'run' }),
      forWorker: fixture(({ run }) => run.worker, { scope: 'worker' }),
      forScenario: fixture(({ unique }) => unique.id('order')),
      // @ts-expect-error  `unique` belongs to one scenario: a worker's factory does not have it
      forWorkerToo: fixture(({ unique }) => unique.id(), { scope: 'worker' }),
    };
  },
});
void ofRun;

// ---- both names are the world's own
// @ts-expect-error  `run` is a built-in name of the world
root.group('named-run', { fixtures() { return { run: fixture(() => 1) }; } });
// @ts-expect-error  `unique` is a built-in name of the world
root.group('named-unique', { fixtures() { return { unique: fixture(() => 1) }; } });
