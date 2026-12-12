import { fileURLToPath } from "node:url"

/**
 * Workspace packages export their TypeScript sources under the "source" condition. Resolving
 * it in both bundles means `nuxt dev` picks up package edits without a `tsc -b` first.
 */
const conditions = ["source"]

/** The e2e test builds into its own directories, so it can run while `nuxt dev` is up. */
const suffix = process.env["PERF_LAB_UI_BUILD"] === "e2e" ? "-e2e" : ""

export default defineNuxtConfig({
  compatibilityDate: "2026-12-01",
  devtools: { enabled: true },
  telemetry: false,
  css: ["~/assets/main.css"],
  runtimeConfig: {
    // Server-only. Override with NUXT_BUDGETS_FILE.
    budgetsFile: fileURLToPath(new URL("../../perf-budgets.json", import.meta.url)),
  },
  buildDir: `.nuxt${suffix}`,
  nitro: {
    exportConditions: conditions,
    output: { dir: `.output${suffix}` },
    // The server runs on Node 26 (devcontainer); no need to down-level modern syntax.
    esbuild: { options: { target: "node26" } },
    // Effect diagnostics in the editor for server code (tsserver plugin, see README "Editor").
    typescript: {
      tsConfig: {
        compilerOptions: {
          plugins: [
            {
              name: "@effect/language-service",
              diagnosticSeverity: { unstableApiUsage: "off", anyUnknownInErrorContext: "error" },
            },
          ],
        },
      },
    },
  },
  vite: { resolve: { conditions } },
})
