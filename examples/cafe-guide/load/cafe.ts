/**
 * Where the load's café listens. `perf.targets` matches a port exactly, so the load cannot take whatever port is free, as
 * the guide's suite does. It is a loopback address, and nothing in the environment changes it.
 */
export const CAFE_PORT = 47613;
export const CAFE_URL = `http://127.0.0.1:${CAFE_PORT}`;

/** The demo key of the café the load starts. */
export const CAFE_KEY = "demo-cafe-key-0001";
