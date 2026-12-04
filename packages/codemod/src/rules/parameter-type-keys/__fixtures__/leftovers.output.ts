import { defineParameterType } from "@autometa/runner";
import { shared } from "./shared";

defineParameterType({
  name: "money",
  regexp: /\$\d+/,
  transformer: (value: string, app) => app.currency.parse(value),
});

defineParameterType({
  name: "user",
  regexp: /\w+/,
  type: User,
});

defineParameterType({ name: "both", regex: /a/, regexpPattern: /b/ });

defineParameterType(shared);
