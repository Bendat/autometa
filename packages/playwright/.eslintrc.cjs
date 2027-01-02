module.exports = {
  root: true,
  extends: ["custom"],
  overrides: [
    {
      // The declaration types infer through `{}` (no children, no path parameters) and `any` (a declaration of any shape).
      files: ["src/ui/*.ts", "type-tests/**/*.ts"],
      rules: {
        "@typescript-eslint/ban-types": ["error", { types: { "{}": false } }],
        "@typescript-eslint/no-explicit-any": "off",
      },
    },
    {
      // `claim<T>()` is all type parameter.
      files: ["type-tests/expect.ts"],
      rules: { "@typescript-eslint/no-unused-vars": "off" },
    },
  ],
};
