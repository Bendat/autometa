import { release } from "node:os";

import { version as messagesVersion, type Meta } from "@cucumber/messages";

export interface MetaInput {
  /** The version of the Autometa implementation writing the stream. */
  readonly implementationVersion: string;
  readonly runtimeVersion: string;
  readonly osName: string;
  readonly osVersion?: string;
  readonly cpuName: string;
}

/** Builds the `meta` message from known values. Pure. */
export function createMeta(input: MetaInput): Meta {
  return {
    protocolVersion: messagesVersion,
    implementation: { name: "autometa", version: input.implementationVersion },
    runtime: { name: "node.js", version: input.runtimeVersion },
    os: { name: input.osName, ...(input.osVersion !== undefined ? { version: input.osVersion } : {}) },
    cpu: { name: input.cpuName },
  };
}

/** Reads the running process for the values `createMeta` needs. */
export function detectMeta(implementationVersion: string): Meta {
  return createMeta({
    implementationVersion,
    runtimeVersion: process.versions.node,
    osName: process.platform,
    osVersion: release(),
    cpuName: process.arch,
  });
}
