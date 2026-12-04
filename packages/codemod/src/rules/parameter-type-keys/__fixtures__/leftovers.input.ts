import { defineParameterType } from "@autometa/runner";
import { shared } from "./shared";

defineParameterType({
  name: "money",
  regex: /\$\d+/,
  transform: (value: string, app) => app.currency.parse(value),
});

defineParameterType({
  name: "user",
  regex: /\w+/,
  type: User,
});

defineParameterType({ name: "both", regex: /a/, regexpPattern: /b/ });

defineParameterType(shared);
