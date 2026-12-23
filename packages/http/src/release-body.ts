import { finished } from "node:stream";

/**
 * Lets go of a streamed body that the caller will not be handed, so its connection is free: a web stream is cancelled and a
 * Node stream destroyed. It is not waited for, and a failure (a stream something else is reading) changes nothing. Any
 * other body is left alone.
 */
export function releaseBody(body: unknown): void {
  if (typeof body !== "object" || body === null) return;
  const stream = body as { getReader?: unknown; cancel?: () => unknown; pipe?: unknown; destroy?: () => unknown };
  const ignore = (): undefined => undefined;
  try {
    // Both members of each: a parsed or validated body may be an object with a `cancel` of its own.
    if (typeof stream.getReader === "function" && typeof stream.cancel === "function") {
      Promise.resolve(stream.cancel()).catch(ignore);
    } else if (typeof stream.pipe === "function" && typeof stream.destroy === "function") {
      stream.destroy();
    }
  } catch {
    // The error being thrown is the one to report.
  }
}

/**
 * Calls `done` once a body is over: at once for a body that is not a stream, and for a web or a Node stream when it has
 * been read to its end, cancelled, destroyed or has failed. The stream is only watched, never read or locked.
 */
export function whenBodyDone(body: unknown, done: () => void): void {
  if (typeof body === "object" && body !== null) {
    const stream = body as { getReader?: unknown; pipe?: unknown };
    if (typeof stream.getReader === "function" || typeof stream.pipe === "function") {
      try {
        finished(body as NodeJS.ReadableStream, () => done());
        return;
      } catch {
        // Not a stream Node can watch, so there is nothing to wait for.
      }
    }
  }
  done();
}
