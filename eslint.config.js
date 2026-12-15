// Lint rules for Skim. The extension is plain browser JavaScript with no build step: files in
// each folder are classic scripts that share one global scope, so names defined in one file and
// used in another are fine here.
import js from "@eslint/js";
import globals from "globals";

const commonRules = {
  "no-var": "error",
  "prefer-const": "error",
  eqeqeq: ["error", "smart"],
};

export default [
  { ignores: ["node_modules/"] },
  js.configs.recommended,
  {
    files: ["src/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: {
        ...globals.browser,
        ...globals.serviceworker,
        ...globals.webextensions,
        LanguageModel: "readonly",
      },
    },
    rules: {
      ...commonRules,
      // Variables declared in one file may be changed by another, which ESLint can't see.
      "prefer-const": "off",
      "no-undef": "off",
      "no-unused-vars": "off",
      "no-redeclare": "off",
    },
  },
  {
    files: ["tests/**/*.mjs", "eslint.config.js"],
    languageOptions: { sourceType: "module", globals: globals.node },
    rules: { ...commonRules, "no-unused-vars": ["error", { argsIgnorePattern: "^_" }] },
  },
];
