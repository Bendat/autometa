import { api } from "../node";

/** `api/example`: a module of the api group. It sees its own steps, the api group's and the root's. */
export const example = api.module("example", {});
export const { Given, Then, BeforeFeature, AfterFeature, BeforeRule, AfterRule } = example;
