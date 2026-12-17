export interface ChatPoint { x: number; y: number }
export interface ChatBounds { x: number; y: number; width: number; height: number }

export function clampChatPosition(point: ChatPoint, size: { width: number; height: number }, bounds: ChatBounds): ChatPoint {
  const margin = 12
  return {
    x: Math.max(bounds.x + margin, Math.min(point.x, bounds.x + bounds.width - size.width - margin)),
    y: Math.max(bounds.y + margin, Math.min(point.y, bounds.y + bounds.height - size.height - margin)),
  }
}

export function chatPanelPosition(anchor: ChatBounds, size: { width: number; height: number }, bounds: ChatBounds): ChatPoint {
  const above = anchor.y - size.height - 12
  return clampChatPosition({
    x: anchor.x + anchor.width - size.width,
    y: above >= bounds.y + 12 ? above : anchor.y + anchor.height + 12,
  }, size, bounds)
}
