import { web } from "../node";

// The scenarios of this module are given Playwright's `page`. Without the line, reading `page` fails with AM2538.
export const board = web.module("board", { playwright: ["page"] });
export const { When, Then, After } = board;
