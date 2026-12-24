/**
 * A load shared between worker processes (design performance-mode PF38): each drives its share with its own clock.
 * A closed model's virtual users are split as evenly as can be; an open model's rate, users and queue are divided, and
 * each worker starts a little later than the one before, so their arrivals interleave rather than land together.
 */
import type { LoadModel } from "./run-load";

/** `total` split `workers` ways as evenly as can be: worker `k` (from 0) gets the one more of any remainder first. */
export const shareOf = (total: number, workers: number, k: number): number =>
  Math.floor(total / workers) + (k < total % workers ? 1 : 0);

/** Worker `k`'s share of a load (from 0), and how long after the others' start its schedule starts. */
export interface ModelShare {
  readonly model: LoadModel;
  readonly offsetMs: number;
}

export function splitModel(model: LoadModel, workers: number, k: number): ModelShare {
  if (!Number.isInteger(workers) || workers < 1 || !Number.isInteger(k) || k < 0 || k >= workers) {
    throw new RangeError(`worker ${String(k)} of ${String(workers)} is not a share of a load`);
  }
  if (model.kind === "closed") {
    return { model: { ...model, vus: shareOf(model.vus, workers, k) }, offsetMs: 0 };
  }
  const stages = model.stages.map((stage) => ({ ...stage, from: stage.from / workers, to: stage.to / workers }));
  // The whole load's first rate: worker k starts k arrivals' worth of it late.
  const rate = model.stages.map((stage) => stage.from || stage.to).find((each) => each > 0) ?? 0;
  return {
    model: {
      ...model,
      stages,
      maxVus: shareOf(model.maxVus, workers, k),
      ...(model.maxQueued !== undefined ? { maxQueued: shareOf(model.maxQueued, workers, k) } : {}),
    },
    offsetMs: rate > 0 ? (1000 * k) / rate : 0,
  };
}

/** The most workers a load can use: one virtual user each, at least. */
export const mostWorkers = (model: LoadModel): number => (model.kind === "closed" ? model.vus : model.maxVus);

/**
 * Worker `k`'s share of one group of a load (PF49), or `undefined` when it carries none of it: a group with fewer users
 * than there are workers goes to the first workers, one user each, and an open one's rate is divided among those alone,
 * so no arrival lands where there is no user for it.
 */
export function splitGroup(model: LoadModel, workers: number, k: number): ModelShare | undefined {
  const carriers = Math.min(workers, mostWorkers(model));
  return k < carriers ? splitModel(model, carriers, k) : undefined;
}
