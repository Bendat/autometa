/**
 * Create an opaque identifier for an event, using `crypto.randomUUID` when the
 * runtime has it.
 */
export const defaultIdFactory = (): string => {
  const crypto = (
    globalThis as typeof globalThis & {
      crypto?: { randomUUID?: () => string };
    }
  ).crypto;
  if (crypto && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
