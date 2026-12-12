import { Migrator } from "effect/sql"
import init from "./0001_init.ts"
import resultsUrlIndex from "./0002_results_url_index.ts"

/** Keys are `<id>_<name>`; the Migrator applies them in id order, once each. */
export const loader = Migrator.fromRecord({
  "0001_init": init,
  "0002_results_url_index": resultsUrlIndex,
})
