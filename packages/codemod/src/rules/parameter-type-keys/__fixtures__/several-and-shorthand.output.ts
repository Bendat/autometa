import { defineParameterType } from "@autometa/runner";

const regex = /\d+ items?/;

defineParameterType(
  { name: "count", regexp: /\d+/, transformer: Number },
  { name: "items", regexp: regex, transformer: (text: string) => parseInt(text, 10) }
);
