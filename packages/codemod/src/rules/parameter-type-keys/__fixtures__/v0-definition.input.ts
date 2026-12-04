import { defineParameterType } from "@autometa/runner";

defineParameterType({
  name: "color",
  regex: /red|blue|yellow/,
  transform: (value: string) => Color(value),
});

defineParameterType({
  name: "shade",
  regex: [/light/, /dark/],
  transform(value: string) {
    return value.toUpperCase();
  },
});
