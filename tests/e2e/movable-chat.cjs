// Isolated browser check of the real hook: no login, AI requests or DB writes.
// Run with: node tests/e2e/movable-chat.cjs
const fs = require("node:fs")
const path = require("node:path")
const assert = require("node:assert/strict")
const ts = require("typescript")
const { chromium } = require("playwright")
const root = path.resolve(__dirname, "../..")
const modules = new Map()
function bundle(file) {
  file = require.resolve(file)
  if (modules.has(file)) return file
  modules.set(file, "")
  let source = fs.readFileSync(file, "utf8")
  if (file.endsWith(".ts")) source = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  source = source.replace(/process\.env\.NODE_ENV/g, '"production"')
  source = source.replace(/require\(["']([^"']+)["']\)/g, (_, name) => {
    const target = name.startsWith("@/") ? path.join(root, "src", name.slice(2)) + ".ts" : require.resolve(name, { paths: [path.dirname(file)] })
    return `require(${JSON.stringify(bundle(target))})`
  })
  modules.set(file, source)
  return file
}
const react = bundle(require.resolve("react"))
const dom = bundle(require.resolve("react-dom/client"))
const hook = bundle(path.join(root, "src/components/shared/use-movable-chat.ts"))
const script = `const modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:(module,exports,require)=>{${code}\n}`).join(",")}};
const cache={}; function require(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](m,m.exports,require)}return cache[id].exports}
const React=require(${JSON.stringify(react)}), {createRoot}=require(${JSON.stringify(dom)}), {useMovableChat}=require(${JSON.stringify(hook)});
function App(){const [open,setOpen]=React.useState(false);const {anchorRef,panelRef,dragHandlers,onKeyDown,shouldToggle}=useMovableChat(open);
return React.createElement('div',{ref:anchorRef,id:'anchor',style:{position:'fixed',right:24,bottom:96,width:56,height:56}},
open&&React.createElement('div',{ref:panelRef,id:'panel',style:{position:'fixed',width:'min(380px, calc(100vw - 32px))',height:400,background:'#ddd',overflow:'auto'}},
React.createElement('div',{...dragHandlers,id:'header',style:{height:56,touchAction:'none'}},'Chat',React.createElement('button',{id:'close',onClick:()=>setOpen(false)},'Close'))),
React.createElement('button',{...dragHandlers,onKeyDown,id:'fab',onClick:e=>{if(shouldToggle()||e.detail===0)setOpen(v=>!v)},style:{width:56,height:56,touchAction:'none'}},React.createElement('span',{id:'icon'},'Chat')))}
createRoot(document.getElementById('root')).render(React.createElement(App));`

async function main() {
  const browser = await chromium.launch({ headless: true })
  try {
    for (const width of [390, 820, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      await page.setContent('<div id="root"></div>')
      await page.addScriptTag({ content: script })
      const fab = page.locator("#fab")
      await fab.waitFor()
      const start = await fab.boundingBox()
      await page.mouse.move(start.x + 28, start.y + 28)
      await page.mouse.down()
      await page.mouse.move(40, 60, { steps: 10 })
      await page.mouse.up()
      assert.equal(await page.locator("#panel").count(), 0, "drag must not open chat")
      assert.ok((await fab.boundingBox()).x < start.x)
      await page.locator("#icon").click()
      await page.locator("#panel").waitFor()
      const panel = await page.locator("#panel").boundingBox()
      assert.ok(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= width && panel.y + panel.height <= 900)
      await page.locator("#close").click()
      assert.equal(await page.locator("#panel").count(), 0, "header close remains clickable")
      await fab.focus()
      const before = await fab.boundingBox()
      await page.keyboard.press("ArrowRight")
      assert.ok((await fab.boundingBox()).x > before.x)
      await page.keyboard.press("Enter")
      await page.locator("#panel").waitFor()
      await page.setViewportSize({ width: 320, height: 390 })
      await page.waitForTimeout(100)
      const resized = await page.locator("#panel").boundingBox()
      assert.ok(resized.x >= 0 && resized.y >= 0 && resized.x + resized.width <= 320 && resized.y + resized.height <= 390)
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`PASS movable chat at ${width}px, including resize and keyboard`)
    }
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
