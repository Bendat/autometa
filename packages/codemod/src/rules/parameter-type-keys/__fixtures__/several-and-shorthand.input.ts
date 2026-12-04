import { defineParameterType } from "@autometa/runner";

const regex = /\d+ items?/;

defineParameterType(
  { name: "count", regexpPattern: /\d+/, transform: Number },
  { name: "items", regex, transform: (text: string) => parseInt(text, 10) }
);
