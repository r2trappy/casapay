// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    // supabase/functions/** runs on Deno, not Node/React Native - it uses
    // Deno's `npm:`-prefixed import specifiers, which this config's
    // Node-oriented import resolver can't (and shouldn't try to) resolve.
    // Same reasoning tsconfig.json already excludes it for type-checking.
    ignores: ["dist/*", "supabase/functions/**"],
  }
]);
