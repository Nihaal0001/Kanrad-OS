import { test } from "node:test"
import assert from "node:assert/strict"
import { chatPanelPosition, clampChatPosition } from "../src/lib/chat-position"

test("chat button stays reachable at every viewport edge", () => {
  const bounds = { x: 0, y: 0, width: 390, height: 844 }
  assert.deepEqual(clampChatPosition({ x: -200, y: 2000 }, { width: 56, height: 56 }, bounds), { x: 12, y: 776 })
})
test("panel opens above the button when there is room and below near the top", () => {
  const bounds = { x: 0, y: 0, width: 1440, height: 900 }
  const size = { width: 380, height: 500 }
  assert.deepEqual(chatPanelPosition({ x: 1300, y: 800, width: 56, height: 56 }, size, bounds), { x: 976, y: 288 })
  assert.deepEqual(chatPanelPosition({ x: 12, y: 12, width: 56, height: 56 }, size, bounds), { x: 12, y: 80 })
})
test("panel is clamped on a narrow viewport and after a keyboard resize", () => {
  const bounds = { x: 0, y: 100, width: 320, height: 300 }
  const point = chatPanelPosition({ x: 250, y: 500, width: 56, height: 56 }, { width: 288, height: 250 }, bounds)
  assert.deepEqual(point, { x: 18, y: 138 })
})
