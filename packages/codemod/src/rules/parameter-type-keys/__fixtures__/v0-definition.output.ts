import { defineParameterType } from "@autometa/runner";

defineParameterType({
  name: "color",
  regexp: /red|blue|yellow/,
  transformer: (value: string) => Color(value),
});

defineParameterType({
  name: "shade",
  regexp: [/light/, /dark/],
  transformer(value: string) {
    return value.toUpperCase();
  },
});
