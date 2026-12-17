"use client"

import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react"
import { chatPanelPosition, clampChatPosition, type ChatPoint } from "@/lib/chat-position"

function viewportBounds() {
  const viewport = window.visualViewport
  return {
    x: viewport?.offsetLeft ?? 0, y: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
  }
}

export function useMovableChat(open: boolean) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const position = useRef<ChatPoint | null>(null)
  const gesture = useRef<{ id: number; x: number; y: number; start: ChatPoint; moved: boolean } | null>(null)
  const suppressClick = useRef(false)

  const place = useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const bounds = viewportBounds()
    if (position.current) {
      position.current = clampChatPosition(position.current, { width: 56, height: 56 }, bounds)
      Object.assign(anchor.style, {
        left: `${position.current.x}px`, top: `${position.current.y}px`, right: "auto", bottom: "auto",
      })
    }
    const panel = panelRef.current
    if (panel) {
      panel.style.maxHeight = `${Math.max(0, Math.min(600, bounds.height - 24))}px`
      const rect = anchor.getBoundingClientRect()
      const point = chatPanelPosition({ x: rect.left, y: rect.top, width: 56, height: 56 }, panel.getBoundingClientRect(), bounds)
      Object.assign(panel.style, { left: `${point.x}px`, top: `${point.y}px`, right: "auto", bottom: "auto" })
    }
  }, [])

  useEffect(() => {
    place()
    const observer = new ResizeObserver(place)
    if (panelRef.current) observer.observe(panelRef.current)
    window.addEventListener("resize", place)
    window.visualViewport?.addEventListener("resize", place)
    window.visualViewport?.addEventListener("scroll", place)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", place)
      window.visualViewport?.removeEventListener("resize", place)
      window.visualViewport?.removeEventListener("scroll", place)
    }
  }, [open, place])

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0) return
    // Header controls keep their ordinary click/keyboard behaviour.
    const control = (event.target as Element).closest("button, input, a")
    if (control && control !== event.currentTarget) return
    const rect = anchorRef.current?.getBoundingClientRect()
    if (!rect) return
    suppressClick.current = false
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: { x: rect.left, y: rect.top }, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const drag = gesture.current
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 6) return
    drag.moved = true
    suppressClick.current = true
    position.current = { x: drag.start.x + dx, y: drag.start.y + dy }
    place()
  }

  function onPointerEnd(event: PointerEvent<HTMLElement>) {
    if (gesture.current?.id !== event.pointerId) return
    gesture.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const delta: Record<string, ChatPoint> = { ArrowLeft: { x: -16, y: 0 }, ArrowRight: { x: 16, y: 0 }, ArrowUp: { x: 0, y: -16 }, ArrowDown: { x: 0, y: 16 } }
    const step = delta[event.key]
    const rect = anchorRef.current?.getBoundingClientRect()
    if (!step || !rect) return
    event.preventDefault()
    position.current = { x: rect.left + step.x, y: rect.top + step.y }
    place()
  }

  return {
    anchorRef, panelRef, onKeyDown,
    dragHandlers: { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onLostPointerCapture: onPointerEnd },
    shouldToggle: () => { const suppressed = suppressClick.current; suppressClick.current = false; return !suppressed },
  }
}
