import { defineParameterType } from "./local";

defineParameterType({ name: "x", regex: /x/, transform: String });
