module.exports = {
  root: true,
  extends: ["custom"],
  // The shared config resolves its parser against TypeScript 4.9, which cannot read `const` type parameters.
  // This package builds with TypeScript 5.9, so it takes the parser installed beside it.
  parser: require.resolve("@typescript-eslint/parser"),
  overrides: [
    {
      // Declarations and test sinks: the empty functions and the ambient `any` are the point.
      files: ["type-tests/**/*.ts"],
      rules: {
        "@typescript-eslint/no-empty-function": "off",
        "@typescript-eslint/no-namespace": "off",
        "@typescript-eslint/no-explicit-any": "off",
        "@typescript-eslint/ban-types": "off",
        "@typescript-eslint/no-unused-vars": "off",
      },
    },
    {
      // The types and signatures of this package use `any` where inference needs it (`NodeBase<NodeKind, any>`), and
      // `{}` as the empty record that a merge starts from (`Flat<{} & Child>`): the empty record is the meaning.
      files: ["src/**/*.ts"],
      rules: {
        "@typescript-eslint/no-explicit-any": "off",
        "@typescript-eslint/ban-types": "off",
        "@typescript-eslint/no-empty-interface": "off",
      },
    },
  ],
};
