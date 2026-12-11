import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const SRC = join(import.meta.dirname, "..", "src")
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith(".tsx")) out.push(p)
  }
  return out
}

test("every icon-size button has an accessible name (aria-label, title, sr-only text or is hidden from AT)", () => {
  const bad: string[] = []
  for (const f of walk(SRC)) {
    if (f.includes("/components/ui/")) continue
    const s = readFileSync(f, "utf8")
    for (const m of s.matchAll(/<(Button|button)\b([^>]*?)>([\s\S]*?)<\/\1>/g)) {
      const props = m[2], body = m[3]
      if (!/size="icon(-\w+)?"/.test(props)) continue
      if (/aria-label|aria-labelledby|title=|aria-hidden/.test(props) || /sr-only/.test(body)) continue
      if (body.replace(/<[^>]+>|\{[^}]*\}/g, "").trim()) continue // visible text
      bad.push(`${f.replace(SRC, "src")}:${s.slice(0, m.index).split("\n").length}`)
    }
  }
  assert.deepEqual(bad, [])
})
