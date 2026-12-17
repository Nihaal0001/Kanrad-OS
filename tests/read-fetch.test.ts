import { test } from "node:test"
import assert from "node:assert/strict"
import { fetchReadWithRetry } from "@/lib/read-fetch"

const url = "https://example.invalid/rest/v1/orders"
const pause = async () => {}

test("transient gateway read errors retry once with the same portal headers", async () => {
  for (const status of [502, 503, 504]) {
    let calls = 0
    const fetcher: typeof fetch = async (_, init) => {
      assert.equal(new Headers(init?.headers).get("Accept-Profile"), "cooker")
      return new Response("[]", { status: ++calls === 1 ? status : 200 })
    }
    const res = await fetchReadWithRetry(url, { headers: { "Accept-Profile": "cooker" } }, fetcher, pause)
    assert.equal(res.status, 200)
    assert.equal(calls, 2)
  }
})

test("network read failure retries once, persistent failure remains visible", async () => {
  let calls = 0
  const fetcher: typeof fetch = async () => { calls++; throw new TypeError("fetch failed") }
  await assert.rejects(fetchReadWithRetry(url, undefined, fetcher, pause), /fetch failed/)
  assert.equal(calls, 2)
})

test("a recovered network read returns real data, not an empty fallback", async () => {
  let calls = 0
  const fetcher: typeof fetch = async () => {
    if (++calls === 1) throw new TypeError("fetch failed")
    return Response.json([{ id: "existing-order" }])
  }
  const response = await fetchReadWithRetry(url, undefined, fetcher, pause)
  assert.deepEqual(await response.json(), [{ id: "existing-order" }])
  assert.equal(calls, 2)
})

test("persistent gateway failure stops after two attempts and preserves the error response", async () => {
  let calls = 0
  const fetcher: typeof fetch = async () => { calls++; return new Response("unavailable", { status: 503 }) }
  const response = await fetchReadWithRetry(url, undefined, fetcher, pause)
  assert.equal(response.status, 503)
  assert.equal(await response.text(), "unavailable")
  assert.equal(calls, 2)
})

test("writes and authentication/validation failures are never retried", async () => {
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    let calls = 0
    const fetcher: typeof fetch = async () => { calls++; return new Response(null, { status: 503 }) }
    assert.equal((await fetchReadWithRetry(url, { method }, fetcher, pause)).status, 503)
    assert.equal(calls, 1)
  }
  for (const status of [400, 401, 403, 404, 429, 500]) {
    let calls = 0
    const fetcher: typeof fetch = async () => { calls++; return new Response(null, { status }) }
    assert.equal((await fetchReadWithRetry(url, undefined, fetcher, pause)).status, status)
    assert.equal(calls, 1)
  }
})

test("aborted reads and programming errors are not retried", async () => {
  const controller = new AbortController()
  controller.abort()
  let calls = 0
  const fetcher: typeof fetch = async () => { calls++; throw new TypeError("fetch failed") }
  await assert.rejects(fetchReadWithRetry(url, { signal: controller.signal }, fetcher, pause))
  assert.equal(calls, 1)
  calls = 0
  await assert.rejects(fetchReadWithRetry(url, undefined, async () => { calls++; throw new Error("bug") }, pause), /bug/)
  assert.equal(calls, 1)
})

test("HEAD reads retry and Request methods are respected", async () => {
  let calls = 0
  const fetcher: typeof fetch = async () => new Response(null, { status: ++calls === 1 ? 503 : 200 })
  assert.equal((await fetchReadWithRetry(new Request(url, { method: "HEAD" }), undefined, fetcher, pause)).status, 200)
  calls = 0
  assert.equal((await fetchReadWithRetry(new Request(url, { method: "POST" }), undefined, fetcher, pause)).status, 503)
  assert.equal(calls, 1)
})

test("a hung read times out without retrying, while writes keep their original signal", async () => {
  let calls = 0
  const fetcher: typeof fetch = async (_, init) => new Promise((resolve, reject) => {
    calls++
    const timer = setTimeout(() => resolve(new Response("too late")), 200)
    init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal?.reason) }, { once: true })
  })
  await assert.rejects(fetchReadWithRetry(url, undefined, fetcher, pause, 10), { name: "TimeoutError" })
  assert.equal(calls, 1)
  const signal = new AbortController().signal
  const init = { method: "POST", signal }
  await fetchReadWithRetry(url, init, async (_, received) => {
    assert.equal(received, init)
    return new Response(null)
  }, pause, 10)
})

test("the deadline is shared by retries and caller cancellation still stops reads", async () => {
  let calls = 0
  await assert.rejects(fetchReadWithRetry(url, undefined, async () => {
    calls++
    return new Response(null, { status: 503 })
  }, () => new Promise(resolve => setTimeout(resolve, 40)), 10), { name: "TimeoutError" })
  assert.equal(calls, 1)

  const controller = new AbortController()
  const reading = fetchReadWithRetry(url, { signal: controller.signal }, async (_, init) => new Promise((_, reject) => {
    calls++
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
  }), pause)
  controller.abort()
  await assert.rejects(reading, { name: "AbortError" })
  assert.equal(calls, 2)
})
