import { test } from "node:test"
import assert from "node:assert/strict"
import { confirmNavigation, confirmFormClose, confirmSignOut, hasUnsavedChanges, registerUnsavedGuard } from "@/lib/unsaved-changes"

test("clean forms do not interrupt navigation", () => {
  const remove = registerUnsavedGuard({ dirty: false, busy: false })
  try { assert.equal(confirmNavigation(() => assert.fail()), true) } finally { remove() }
})

test("declining discard preserves the dirty form and blocks navigation", () => {
  const guard = { dirty: true, busy: false }
  const remove = registerUnsavedGuard(guard)
  try {
    assert.equal(confirmNavigation(() => false), false)
    assert.equal(guard.dirty, true)
    assert.equal(confirmFormClose(guard, () => false), false)
    assert.equal(confirmNavigation(() => true), true)
  } finally { remove() }
})

test("an in-flight save cannot be discarded, and marking saved permits navigation", () => {
  const guard = { dirty: true, busy: true }
  const remove = registerUnsavedGuard(guard)
  try {
    assert.equal(confirmNavigation(() => assert.fail()), false)
    assert.equal(confirmFormClose(guard, () => assert.fail()), false)
    guard.dirty = false; guard.busy = false
    assert.equal(confirmNavigation(() => assert.fail()), true)
  } finally { remove() }
  assert.equal(hasUnsavedChanges(), false)
})

test("nested forms are independent and cleaned up on unmount", () => {
  const parent = { dirty: true, busy: false }
  const remove = registerUnsavedGuard(parent)
  try {
    assert.equal(confirmFormClose({ dirty: false, busy: false }, () => assert.fail()), true)
    assert.equal(confirmNavigation(() => false), false)
  } finally { remove() }
  assert.equal(hasUnsavedChanges(), false)
})

test("declining sign-out does not clear the form or auth; accepting avoids a second unload prompt", () => {
  const guard = { dirty: true, busy: false }
  const remove = registerUnsavedGuard(guard)
  try {
    assert.equal(confirmSignOut(() => false), false)
    assert.equal(guard.dirty, true)
    assert.equal(confirmSignOut(() => true), true)
    assert.equal(hasUnsavedChanges(), false)
  } finally { remove() }
})
