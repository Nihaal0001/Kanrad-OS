// Lets `node --test` run the real TypeScript sources: Node 25 strips the types itself; this hook adds
// the two things Node lacks — the "@/..." import alias and extensionless relative imports.
import { register } from "node:module"

register("./alias-hooks.mjs", import.meta.url)
