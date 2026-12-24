/**
 * A latency histogram for the performance mode (design performance-mode PF19): log-sized buckets, so a value is
 * read back within {@link RELATIVE_ERROR} of what was recorded, from 1 µs to as long as a run takes. Buckets are a
 * sparse map of counts, so two histograms merge by adding counts and one travels as plain JSON from a worker to
 * the main process.
 *
 * Values are milliseconds. Percentiles follow the nearest-rank rule and are clamped to the smallest and largest
 * value recorded.
 */

/** How far a percentile read back may be from the recorded value it stands for, as a share of it. */
export const RELATIVE_ERROR = 0.01;

/** Each bucket is this many times wider than the one below it; a bucket is read at its geometric middle. */
const GROWTH = (1 + RELATIVE_ERROR) ** 2;
const LOG_GROWTH = Math.log(GROWTH);
/** The smallest value told apart: a microsecond. Anything smaller is counted in the bucket of this value. */
const FLOOR_MS = 0.001;

/** A histogram as JSON: what {@link LatencyHistogram.fromJSON} reads back. */
export interface LatencyHistogramJSON {
  readonly count: number;
  readonly sum: number;
  /** Absent when `count` is 0. */
  readonly min?: number;
  readonly max?: number;
  /** Bucket index, as a string key, to how many values fell in it. */
  readonly buckets: Readonly<Record<string, number>>;
}

/** The figures a summary table shows. Everything but `count` is absent when nothing was recorded. */
export interface LatencySummary {
  readonly count: number;
  readonly min?: number;
  readonly max?: number;
  readonly mean?: number;
  readonly p50?: number;
  readonly p90?: number;
  readonly p95?: number;
  readonly p99?: number;
  readonly p999?: number;
}

/** How a bucket index reads back, for a reader of the JSON elsewhere: bucket `i` starts at `floorMs × growth^i`. */
export const HISTOGRAM_SCALE = { floorMs: FLOOR_MS, growth: GROWTH } as const;

/** The bucket a value falls in: its index in {@link LatencyHistogramJSON.buckets}. */
export const bucketOf = (ms: number): number => Math.floor(Math.log(Math.max(ms, FLOOR_MS) / FLOOR_MS) / LOG_GROWTH);

/** The value a bucket stands for: its geometric middle, within `RELATIVE_ERROR` of anything inside it. */
const valueOf = (bucket: number): number => FLOOR_MS * GROWTH ** (bucket + 0.5);

export class LatencyHistogram {
  private _buckets = new Map<number, number>();
  private _count = 0;
  private _sum = 0;
  private _min = Number.POSITIVE_INFINITY;
  private _max = Number.NEGATIVE_INFINITY;

  /** How many values were recorded. */
  get count(): number {
    return this._count;
  }

  /** The sum of the values recorded, in ms. */
  get sum(): number {
    return this._sum;
  }

  /** The smallest value recorded, or `undefined`. */
  get min(): number | undefined {
    return this._count === 0 ? undefined : this._min;
  }

  /** The largest value recorded, or `undefined`. */
  get max(): number | undefined {
    return this._count === 0 ? undefined : this._max;
  }

  /** The mean of the values recorded (exact, not from the buckets), or `undefined`. */
  get mean(): number | undefined {
    return this._count === 0 ? undefined : this._sum / this._count;
  }

  /** Records one value, in milliseconds. A negative or non-finite value is a `RangeError`: it is a bug in the caller. */
  record(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new RangeError(`A latency is a finite number of milliseconds, 0 or more; got ${String(ms)}`);
    }
    const bucket = bucketOf(ms);
    this._buckets.set(bucket, (this._buckets.get(bucket) ?? 0) + 1);
    this._count += 1;
    this._sum += ms;
    this._min = Math.min(this._min, ms);
    this._max = Math.max(this._max, ms);
  }

  /** Adds every value of `other` to this one. `other` is unchanged. */
  merge(other: LatencyHistogram): this {
    for (const [bucket, count] of other._buckets) {
      this._buckets.set(bucket, (this._buckets.get(bucket) ?? 0) + count);
    }
    this._count += other._count;
    this._sum += other._sum;
    this._min = Math.min(this._min, other._min);
    this._max = Math.max(this._max, other._max);
    return this;
  }

  /** Adds every value of a histogram still in its JSON form, without building one of it first. */
  mergeJSON(json: LatencyHistogramJSON): this {
    for (const [bucket, count] of Object.entries(json.buckets)) {
      this._buckets.set(Number(bucket), (this._buckets.get(Number(bucket)) ?? 0) + count);
    }
    this._count += json.count;
    this._sum += json.sum;
    if (json.count > 0) {
      this._min = Math.min(this._min, json.min as number);
      this._max = Math.max(this._max, json.max as number);
    }
    return this;
  }

  /** The value below which `p` percent of the values fall (nearest rank), or `undefined` when nothing was recorded. */
  percentile(p: number): number | undefined {
    if (this._count === 0) {
      return undefined;
    }
    const rank = Math.max(1, Math.ceil((Math.min(Math.max(p, 0), 100) / 100) * this._count));
    let seen = 0;
    for (const bucket of [...this._buckets.keys()].sort((a, b) => a - b)) {
      seen += this._buckets.get(bucket) as number;
      if (seen >= rank) {
        return Math.min(Math.max(valueOf(bucket), this._min), this._max);
      }
    }
    return this._max;
  }

  summary(): LatencySummary {
    if (this._count === 0) {
      return { count: 0 };
    }
    return {
      count: this._count,
      min: this._min,
      max: this._max,
      mean: this._sum / this._count,
      p50: this.percentile(50) as number,
      p90: this.percentile(90) as number,
      p95: this.percentile(95) as number,
      p99: this.percentile(99) as number,
      p999: this.percentile(99.9) as number,
    };
  }

  toJSON(): LatencyHistogramJSON {
    const buckets: Record<string, number> = {};
    for (const bucket of [...this._buckets.keys()].sort((a, b) => a - b)) {
      buckets[String(bucket)] = this._buckets.get(bucket) as number;
    }
    return this._count === 0
      ? { count: 0, sum: 0, buckets }
      : { count: this._count, sum: this._sum, min: this._min, max: this._max, buckets };
  }

  /** Reads a histogram as a load-summary record keeps it: counts from bucket `offset` on (D-217). */
  static fromCounts(json: {
    readonly count: number;
    readonly sum: number;
    readonly min?: number;
    readonly max?: number;
    readonly offset?: number;
    readonly counts: readonly number[];
  }): LatencyHistogram {
    const buckets: Record<string, number> = {};
    json.counts.forEach((count, at) => {
      if (count > 0) buckets[String((json.offset ?? 0) + at)] = count;
    });
    return LatencyHistogram.fromJSON({ ...json, buckets });
  }

  static fromJSON(json: LatencyHistogramJSON): LatencyHistogram {
    const histogram = new LatencyHistogram();
    for (const [bucket, count] of Object.entries(json.buckets)) {
      histogram._buckets.set(Number(bucket), count);
    }
    histogram._count = json.count;
    histogram._sum = json.sum;
    if (json.count > 0) {
      histogram._min = json.min as number;
      histogram._max = json.max as number;
    }
    return histogram;
  }
}
