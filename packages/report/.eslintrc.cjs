module.exports = {
  root: true,
  extends: ["custom"],
  overrides: [
    {
      // Tests index into fixtures they have just built.
      files: ["src/__tests__/**/*.ts"],
      rules: { "@typescript-eslint/no-non-null-assertion": "off" },
    },
  ],
};
