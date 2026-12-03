import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const EXTS = [".ts", ".tsx", "/index.ts", "/index.tsx"]

function withExtension(base) {
  if (path.extname(base) && existsSync(base)) return base
  for (const ext of EXTS) if (existsSync(base + ext)) return base + ext
  return null
}

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const hit = withExtension(path.join(root, "src", specifier.slice(2)))
    if (hit) return next(pathToFileURL(hit).href, context)
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const hit = withExtension(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier))
    if (hit) return next(pathToFileURL(hit).href, context)
  }
  return next(specifier, context)
}
