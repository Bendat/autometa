import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AM3407 } from "./errors.js";
import { withHistoryLock } from "./lock.js";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-lock-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A pid that cannot belong to a running process. */
const DEAD = 2 ** 22 + 1;

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((done) => (open = done));
  return { promise, open };
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Records who is inside the lock, and whether two ever were at once. */
function tracker() {
  const log: string[] = [];
  let inside = 0;
  let overlapped = false;
  return {
    log,
    get overlapped() {
      return overlapped;
    },
    enter(who: string) {
      inside += 1;
      overlapped ||= inside > 1;
      log.push(`${who}+`);
    },
    leave(who: string) {
      inside -= 1;
      log.push(`${who}-`);
    },
  };
}

const locksOf = async (name: string): Promise<string[]> =>
  (await readdir(dir))
    .filter((file) => file.startsWith(`${name}.lock.`))
    .sort();

const seed = (path: string, n: number, mark: object) =>
  writeFile(`${path}.lock.${n}`, JSON.stringify(mark));

describe("withHistoryLock", () => {
  it("runs the work, and leaves the lock released for the next build", async () => {
    const path = join(dir, "plain.jsonl");
    expect(await withHistoryLock(path, async () => 42)).toBe(42);
    expect(await locksOf("plain.jsonl")).toEqual(["plain.jsonl.lock.1"]);
    expect(JSON.parse(await readFile(`${path}.lock.1`, "utf8"))).toMatchObject({
      released: true,
    });
    await withHistoryLock(path, async () => undefined, { waitMs: 100 });
    expect(await locksOf("plain.jsonl")).toEqual([
      "plain.jsonl.lock.1",
      "plain.jsonl.lock.2",
    ]);
  });

  it("releases the lock when the work throws", async () => {
    const path = join(dir, "throws.jsonl");
    await expect(
      withHistoryLock(path, async () => {
        throw new Error("the build failed");
      })
    ).rejects.toThrowError("the build failed");
    await withHistoryLock(path, async () => undefined, { waitMs: 100 });
  });

  it("takes over a lock whose process is gone, and one that is too old", async () => {
    const path = join(dir, "stale.jsonl");
    await seed(path, 1, { pid: DEAD, at: Date.now() });
    await withHistoryLock(path, async () => undefined, { waitMs: 500 });
    expect(await locksOf("stale.jsonl")).toContain("stale.jsonl.lock.2");

    const old = join(dir, "old.jsonl");
    await seed(old, 4, { pid: process.pid, at: Date.now() });
    const long = new Date(Date.now() - 10 * 60_000);
    await utimes(`${old}.lock.4`, long, long);
    let ran = false;
    await withHistoryLock(
      old,
      async () => {
        ran = true;
      },
      { waitMs: 500, staleMs: 60_000 }
    );
    expect(ran).toBe(true);
    expect(await locksOf("old.jsonl")).toContain("old.jsonl.lock.5");
  });

  it("finds a lock spelt in another case, as a file system that ignores case does", async () => {
    // On Windows and macOS `case.jsonl` and `CASE.jsonl` are one file, and the folder lists its lock
    // as it was first spelt: a build of the other spelling must see that lock, not try to make
    // `CASE.jsonl.lock.1` for ever. Where case matters the two simply take turns.
    await withHistoryLock(join(dir, "case.jsonl"), async () => undefined, { waitMs: 500 });
    let ran = false;
    await withHistoryLock(
      join(dir, "CASE.jsonl"),
      async () => {
        ran = true;
      },
      { waitMs: 500 }
    );
    expect(ran).toBe(true);
  }, 10_000);

  it("fails with AM3407, naming the lock, when a live build holds it past the wait", async () => {
    const path = join(dir, "held.jsonl");
    await seed(path, 3, { pid: process.pid, at: Date.now() });
    const before = await readFile(`${path}.lock.3`, "utf8");
    const failure = await withHistoryLock(path, async () => undefined, {
      waitMs: 100,
    }).catch((cause: unknown) => cause);
    expect(failure).toMatchObject({ code: AM3407, exitCode: 2 });
    expect((failure as Error).message).toContain("held.jsonl.lock.3");
    expect(await readFile(`${path}.lock.3`, "utf8")).toBe(before);
    expect(await locksOf("held.jsonl")).toEqual(["held.jsonl.lock.3"]);
  });

  it("keeps a slow owner's lock from going stale by touching it", async () => {
    const path = join(dir, "slow.jsonl");
    const t = tracker();
    const work = (who: string, ms: number) => async () => {
      t.enter(who);
      await pause(ms);
      t.leave(who);
    };
    const options = { staleMs: 150, refreshMs: 30, waitMs: 3000 };
    const first = withHistoryLock(path, work("slow", 600), options);
    await pause(20);
    const second = withHistoryLock(path, work("next", 10), options);
    await Promise.all([first, second]);
    expect(t.log).toEqual(["slow+", "slow-", "next+", "next-"]);
  });

  it("does not let a build that judged the lock stale before a takeover displace the new holder", async () => {
    const path = join(dir, "delayed.jsonl");
    await seed(path, 1, { pid: DEAD, at: Date.now() });
    const t = tracker();
    const bJudged = gate();
    const bMayAct = gate();
    const aInside = gate();
    const aMayLeave = gate();

    // B judges the dead owner's lock stale, and is held there.
    const b = withHistoryLock(
      path,
      async () => {
        t.enter("B");
        t.leave("B");
      },
      {
        waitMs: 5000,
        afterJudgedStale: async () => {
          bJudged.open();
          await bMayAct.promise;
        },
      }
    );
    await bJudged.promise;
    // A takes over, holds the lock, and is inside its work.
    const a = withHistoryLock(
      path,
      async () => {
        t.enter("A");
        aInside.open();
        await aMayLeave.promise;
        t.leave("A");
      },
      { waitMs: 5000 }
    );
    await aInside.promise;
    const heldByA = await readFile(`${path}.lock.2`, "utf8");

    // B wakes with its view of the stale lock and acts on it: the file it would make is there.
    bMayAct.open();
    await pause(200);
    expect(await readFile(`${path}.lock.2`, "utf8")).toBe(heldByA);
    expect(t.log).toEqual(["A+"]);

    aMayLeave.open();
    await Promise.all([a, b]);
    expect(t.log).toEqual(["A+", "A-", "B+", "B-"]);
    expect(t.overlapped).toBe(false);
  });

  it("lets only one of two builds that both judged the same lock stale take it", async () => {
    const path = join(dir, "both.jsonl");
    await seed(path, 1, { pid: DEAD, at: Date.now() });
    const t = tracker();
    const judged = [gate(), gate()];
    const go = gate();
    const inside = gate();
    const leave = gate();
    const taker = (who: string, n: number, hold: boolean) =>
      withHistoryLock(
        path,
        async () => {
          t.enter(who);
          if (hold) {
            inside.open();
            await leave.promise;
          }
          t.leave(who);
        },
        {
          waitMs: 5000,
          afterJudgedStale: async () => {
            judged[n]?.open();
            await go.promise;
          },
        }
      );
    const x = taker("X", 0, true);
    const y = taker("Y", 1, true);
    await Promise.all(judged.map((g) => g.promise));
    go.open(); // both act on the same stale view at once
    await inside.promise;
    await pause(150);
    expect(t.log).toHaveLength(1); // one is in, the other waits
    const holder = t.log[0] ?? "";
    leave.open();
    await Promise.all([x, y]);
    expect(t.overlapped).toBe(false);
    expect(t.log).toHaveLength(4);
    expect(t.log.slice(0, 2)).toEqual([holder, holder.replace("+", "-")]);
  });

  it("gives up a lock it made late, below one that was made since, and never lets two in", async () => {
    const path = join(dir, "lost.jsonl");
    await seed(path, 1, { pid: DEAD, at: Date.now() });
    const t = tracker();
    const zJudged = gate();
    const zMayAct = gate();
    const fourInside = gate();
    const fourMayLeave = gate();

    // Z judged lock.1 stale, and will make lock.2, a long time from now.
    const z = withHistoryLock(
      path,
      async () => {
        t.enter("Z");
        t.leave("Z");
      },
      {
        waitMs: 5000,
        afterJudgedStale: async () => {
          zJudged.open();
          await zMayAct.promise;
        },
      }
    );
    await zJudged.promise;
    // Meanwhile lock.2 and lock.3 are taken and released, and the holder of lock.4 has cleaned
    // away everything below lock.3, lock.2 included.
    await withHistoryLock(path, async () => undefined, { waitMs: 5000 });
    await withHistoryLock(path, async () => undefined, { waitMs: 5000 });
    const four = withHistoryLock(
      path,
      async () => {
        t.enter("four");
        fourInside.open();
        await fourMayLeave.promise;
        t.leave("four");
      },
      { waitMs: 5000 }
    );
    await fourInside.promise;
    expect(await locksOf("lost.jsonl")).toEqual([
      "lost.jsonl.lock.3",
      "lost.jsonl.lock.4",
    ]);
    const heldByFour = await readFile(`${path}.lock.4`, "utf8");

    // Z wakes, and makes lock.2 (nothing stops it: the file is gone). It is not the highest.
    zMayAct.open();
    await pause(250);
    expect(await readFile(`${path}.lock.4`, "utf8")).toBe(heldByFour);
    expect(t.log).toEqual(["four+"]); // Z is not in
    expect(JSON.parse(await readFile(`${path}.lock.2`, "utf8"))).toMatchObject({
      released: true,
    });

    fourMayLeave.open();
    await Promise.all([four, z]);
    expect(t.log).toEqual(["four+", "four-", "Z+", "Z-"]);
    expect(t.overlapped).toBe(false);
  });

  it("leaves at most two lock files after many builds one after the other", async () => {
    const path = join(dir, "many.jsonl");
    for (let n = 0; n < 12; n++) {
      await withHistoryLock(path, async () => undefined, { waitMs: 500 });
    }
    expect(await locksOf("many.jsonl")).toEqual([
      "many.jsonl.lock.11",
      "many.jsonl.lock.12",
    ]);
  });

  it("takes turns among builds that start at once, none of them in with another", async () => {
    const path = join(dir, "crowd.jsonl");
    const t = tracker();
    await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        withHistoryLock(
          path,
          async () => {
            t.enter(`b${n}`);
            await pause(5);
            t.leave(`b${n}`);
          },
          { waitMs: 10_000 }
        )
      )
    );
    expect(t.overlapped).toBe(false);
    expect(t.log).toHaveLength(20);
    expect((await locksOf("crowd.jsonl")).length).toBeLessThanOrEqual(2);
    // Windows runners open and rename files slowly; many builds taking turns can pass 5 seconds there.
  }, 30_000);
});
