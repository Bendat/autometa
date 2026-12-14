// The axios recipe in reference/api/http-client.md must take axios itself, as a project would pass it, under the
// repository's strict settings. `type-check` compiles this file; the build leaves `__test__/recipes` out.
import axios from "axios";

import { createAxiosTransport } from "./axios-transport";

export const transportForAxios = createAxiosTransport(axios);
