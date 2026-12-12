import { Migrator } from "effect/sql"
import init from "./0001_init.ts"

/** Keys are `<id>_<name>`; the Migrator applies them in id order, once each. */
export const loader = Migrator.fromRecord({
  "0001_init": init,
})
