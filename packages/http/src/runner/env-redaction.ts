import { redact, redactBytes } from "@autometa/env";
import { valueRedactorState } from "../masked/value-redaction";

/** Has this package mask the env's declared secrets, by value, in everything it masks. Done on import. */
export const installEnvRedaction = (): void => {
  valueRedactorState.set({ text: redact, bytes: redactBytes });
};

installEnvRedaction();
