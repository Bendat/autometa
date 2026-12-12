import { api } from "./node";

// It awaits the stub: the step that calls this does not name `stub`, so nothing has made it ready yet, and the stub's
// factory is asynchronous.
export const stubAddress = async (): Promise<string> => (await api.current().ready("stub")).url;
