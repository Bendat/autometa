import { api } from "../node";

/** `api/other`: a second module of the api group. Its steps are invisible to `api/example`. */
export const other = api.module("other", {});
export const { Given } = other;
