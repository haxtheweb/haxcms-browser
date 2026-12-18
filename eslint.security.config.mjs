// Security-only ESLint gate: the selector from eslint.config.mjs that CI must
// never let through (shell-string exec() interpolation), run as a blocking
// step (`npm run lint:security`). The selector is imported from the base
// config so the two can't drift.
import globals from "globals";
import baseConfig, { noInterpolatedExec } from "./eslint.config.mjs";

// reuse the base ignore list so build output and tests are skipped
const ignores = baseConfig.find((c) => c.ignores && !c.files).ignores;

export default [
  { ignores },
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      "no-restricted-syntax": ["error", noInterpolatedExec],
    },
  },
  {
    files: ["api/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      "no-restricted-syntax": ["error", noInterpolatedExec],
    },
  },
  {
    files: ["src/runtime/**/*.cjs", "src/site/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: {
        ...globals.worker,
        ...globals.commonjs,
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-syntax": ["error", noInterpolatedExec],
    },
  },
  {
    // the Remix in Make browser extension
    files: ["extension/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: { ...globals.browser, ...globals.webextensions },
    },
    rules: {
      "no-restricted-syntax": ["error", noInterpolatedExec],
    },
  },
  {
    // the Open in HAX helper other websites load as a module
    files: ["src/site/open-in-hax.js"],
    languageOptions: { sourceType: "module" },
  },
];
