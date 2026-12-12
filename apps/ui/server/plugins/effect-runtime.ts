import { disposeRuntime } from "../utils/effect"

/** Close the Postgres pool when Nitro shuts down (dev restarts, SIGTERM). */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hookOnce("close", disposeRuntime)
})
