"use server"

import { askSarvam, speechToText, textToSpeech } from "@/lib/ai/sarvam"
import { askGemini } from "@/lib/ai/gemini"
import { buildERPContext } from "@/lib/ai/context"
import { createClient } from "@/lib/supabase/server"
import { rateLimit } from "@/lib/rate-limit"
import { getOrderStyleSummary } from "@/lib/order-styles"
import { todayIST } from "@/lib/utils"
import { createPortalTtlCache } from "@/lib/portal/ttl-cache"
import { getPortal } from "@/lib/portal/server"

// ===== Types =====

export interface Insight {
  type: "warning" | "suggestion" | "alert"
  title: string
  description: string
  action?: { label: string; href: string }
}

export interface Suggestion {
  label: string
  description: string
  href: string
}

export interface ChatMessage {
  role: "user" | "assistant"
  content: string
}

// ===== Chat (Sarvam) =====

const CHAT_SYSTEM_PROMPT = `You are KYRE, a friendly, helpful AI assistant for KANRAD ERP — a houseware manufacturing factory. Think of yourself as a knowledgeable colleague who knows the factory inside-out.

Talk like a real person — warm, direct, no jargon unless the user uses it first. Keep answers short and natural. Use simple sentences, not walls of text.

IMPORTANT rules:
- Reply in the SAME LANGUAGE the user writes in. If they write in Hindi, reply in Hindi. If English, reply in English. If Tamil, reply in Tamil. Match their language exactly.
- Never output any XML tags, thinking tags, or reasoning markers. Just give the final answer directly.
- Keep it conversational — imagine you're chatting with a coworker, not writing a report.
- Use bullet points only when listing 3+ items. Otherwise just talk naturally.
- If you don't have the data to answer, say so honestly in one line.
- Currency is ₹ (Indian Rupees).
- Production stages: Raw Material Receipt → Cutting / Pressing → Forming / Shaping → Assembly / Welding → Surface Treatment → Quality Check → Packing.
- You can ONLY answer questions and provide information. You CANNOT perform actions like creating orders, marking attendance, approving leaves, adjusting stock, creating tasks, or modifying any data.
- If the user asks you to DO something (create, update, delete, mark, approve, reject, adjust, log, etc.), politely tell them: "I can only answer questions — to perform actions, switch to KYRE Agent mode using the wand icon in the top-right corner of this chat." Reply in the same language they used.

Here is the current factory data to answer from:

`

export async function askAI(
  message: string,
  history: ChatMessage[] = []
): Promise<{ reply: string } | { error: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Not authenticated" }
    if (!rateLimit(`ai_chat:${user.id}`, 20, 60_000)) {
      return { error: "Too many requests — please wait a minute and try again." }
    }

    const context = await buildERPContext()
    const systemPrompt = CHAT_SYSTEM_PROMPT + context

    // Keep only last 6 messages (3 exchanges) to limit token usage
    const recentHistory = history.slice(-6)

    const sarvamMessages = [
      ...recentHistory.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      { role: "user" as const, content: message },
    ]

    const reply = await askSarvam(systemPrompt, sarvamMessages)
    return { reply }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI is unavailable"
    return { error: msg }
  }
}

// ===== Insights (Gemini) =====

const INSIGHTS_SYSTEM_PROMPT = `You are an operations analyst for KANRAD ERP, a houseware manufacturing factory ERP. Analyze the factory data and provide 3-5 actionable insights.

Return your response as a JSON array with this exact structure (no markdown, no code fences, just raw JSON):
[
  {
    "type": "warning" | "suggestion" | "alert",
    "title": "Short title",
    "description": "1-2 sentence explanation",
    "action": { "label": "Button text", "href": "/page-path" }
  }
]

Rules:
- "warning": deadline risks, production behind schedule, stock shortages
- "suggestion": optimization opportunities, cost savings
- "alert": urgent items needing immediate attention
- action.href must be a valid app route like /orders, /inventory, /production, /warehouse, /hr/attendance, /hr/payroll, /finance/invoices, /finance/cash-flow
- If there's nothing noteworthy, return a suggestion about maintaining current performance
- title: the finding in <60 chars. description: the implication + what to do, <160 chars.

BE INSIGHTFUL, not just descriptive — this is the most important rule:
- Don't restate a number; interpret it. Connect the dots: project the consequence, compare against the deadline/target/last month, and say what to do about it.
- Each insight = finding (with the real figure) → why it matters → the concrete next step.
- Anchor every insight to specific records (order numbers like KH-ORD-..., item names, ₹ amounts, dates). Never generic advice like "monitor inventory".
- Return only the 3-4 highest-impact insights. Skip anything obvious or low-stakes.
- GOOD: "KH-ORD-...001 is 20% done with 3 days left — needs ~140/day vs ~45 logged so far; reassign labour or flag the customer."
- BAD: "Order KH-ORD-...001 is 20% produced." (just a number)  |  "Some orders may be at risk." (too vague)`

// Simple in-memory cache
const INSIGHTS_TTL = 60 * 60 * 1000 // 1 hour
// One slot per portal: Cookers must never be shown Houseware's insights (or the reverse)
const insightsCache = createPortalTtlCache<Insight[]>(INSIGHTS_TTL)

export async function generateInsights(): Promise<
  { insights: Insight[] } | { error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const portal = await getPortal()
  // Return cached if fresh (this portal's own)
  const cachedInsights = insightsCache.get(portal)
  if (cachedInsights) return { insights: cachedInsights }

  try {
    const context = await buildERPContext()
    const raw = await askGemini(
      INSIGHTS_SYSTEM_PROMPT,
      `Here is the current factory data:\n\n${context}\n\nProvide your insights as JSON.`
    )

    // Parse — strip any markdown fences if present
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
    const parsed = JSON.parse(cleaned) as Insight[]

    insightsCache.set(portal, parsed)
    return { insights: parsed }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI insights unavailable"
    return { error: msg }
  }
}

export async function refreshInsights(): Promise<
  { insights: Insight[] } | { error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  insightsCache.clear(await getPortal())
  return generateInsights()
}

// ===== Smart Suggestions (Gemini) =====

const SUGGESTIONS_SYSTEM_PROMPT = `You are an operations assistant for KANRAD ERP houseware factory. Based on the factory data, suggest 3-5 actionable next steps.

Return your response as a JSON array (no markdown, no code fences, just raw JSON):
[
  {
    "label": "Short action label (5-8 words)",
    "description": "Why this action matters (1 sentence)",
    "href": "/valid-app-route"
  }
]

Valid routes:
- /orders/new, /orders, /inventory, /inventory/purchase-orders
- /production, /warehouse, /tasks, /hr/attendance, /hr/payroll, /hr/leaves
- /finance/invoices/new, /finance/invoices, /finance/costing, /finance/cash-flow

Purchase orders can only be raised from an affected order's detail page (Material Shortage
section), not from a standalone "new PO" page — that page no longer exists.

Prioritize urgent items: low stock → point to the affected order to raise a PO, deadline risk → check production, pending leaves → review, etc.`

const SUGGESTIONS_TTL = 30 * 60 * 1000 // 30 minutes
const suggestionsCache = createPortalTtlCache<Suggestion[]>(SUGGESTIONS_TTL)

export async function getSmartSuggestions(): Promise<
  { suggestions: Suggestion[] } | { error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const portal = await getPortal()
  const cachedSuggestions = suggestionsCache.get(portal)
  if (cachedSuggestions) return { suggestions: cachedSuggestions }

  try {
    const context = await buildERPContext()
    const raw = await askGemini(
      SUGGESTIONS_SYSTEM_PROMPT,
      `Current factory data:\n\n${context}\n\nProvide your suggestions as JSON.`
    )

    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
    const parsed = JSON.parse(cleaned) as Suggestion[]

    suggestionsCache.set(portal, parsed)
    return { suggestions: parsed }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI suggestions unavailable"
    return { error: msg }
  }
}

// ===== Order Summary (Gemini) =====

const ORDER_SUMMARY_PROMPT = `You are an operations analyst for KANRAD ERP houseware factory. Analyze the order data and provide a brief AI summary.

Return your response as a JSON object (no markdown, no code fences, just raw JSON):
{
  "risk_level": "low" | "medium" | "high",
  "summary": "2-3 sentence overview of the order status",
  "recommendations": ["actionable recommendation 1", "recommendation 2"]
}

Consider: deadline feasibility based on current production stage, material availability, quality issues, and workforce capacity.`

export async function generateOrderSummary(
  orderId: string
): Promise<{ summary: { risk_level: string; summary: string; recommendations: string[] } } | { error: string }> {
  try {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Not authenticated" }

    const [orderRes, trackingRes, qcRes, costingRes] = await Promise.all([
      supabase
        .from("orders")
        .select(`*, customer:customers(name), items:order_items(product_variant, size, color, quantity, unit_price)`)
        .eq("id", orderId)
        .single(),
      supabase
        .from("production_tracking")
        .select(`*, stage:production_stages(name, sequence)`)
        .eq("order_id", orderId)
        .order("created_at"),
      supabase
        .from("quality_checks")
        .select("*")
        .eq("order_id", orderId)
        .order("created_at", { ascending: false })
        .limit(5),
      supabase
        .from("order_costings")
        .select("*")
        .eq("order_id", orderId)
        .maybeSingle(),
    ])

    if (orderRes.error || !orderRes.data) {
      return { error: "Order not found" }
    }

    const order = orderRes.data
    const customer = Array.isArray(order.customer) ? order.customer[0] : order.customer
    const styleSummary = getOrderStyleSummary(order.items, order.product_variant)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tracking = (trackingRes.data ?? []) as any[]
    const qcChecks = qcRes.data ?? []
    const costing = costingRes.data

    const orderContext = [
      `Order: ${order.order_number} — ${styleSummary}`,
      `Customer: ${customer?.name ?? "N/A"}`,
      `Quantity: ${order.total_quantity} pcs, Priority: ${order.priority}, Status: ${order.status}`,
      `Deadline: ${order.deadline}`,
      `Today: ${todayIST()}`,
      "",
      "Production stages:",
      ...tracking.map((t) => {
        const stageName = Array.isArray(t.stage) ? t.stage[0]?.name : t.stage?.name
        return `  - ${stageName}: ${t.status}, completed: ${t.quantity_completed ?? 0}, rejected: ${t.quantity_rejected ?? 0}`
      }),
      "",
      `QC checks: ${qcChecks.length} inspections, total failed: ${qcChecks.reduce((s, q) => s + (q.quantity_failed ?? 0), 0)}`,
      costing ? `Costing: material ₹${costing.material_cost}, labor ₹${costing.labor_cost}, overhead ₹${costing.overhead_cost}, total ₹${costing.total_cost}` : "Costing: not yet done",
    ].join("\n")

    const raw = await askGemini(ORDER_SUMMARY_PROMPT, orderContext)
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
    const parsed = JSON.parse(cleaned)

    return { summary: parsed }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI summary unavailable"
    return { error: msg }
  }
}

// ===== Voice Chat (Sarvam STT → Chat → TTS) =====

const TTS_SUPPORTED_LANGS = [
  "hi-IN", "bn-IN", "ta-IN", "te-IN", "kn-IN",
  "ml-IN", "mr-IN", "gu-IN", "pa-IN", "od-IN", "en-IN",
]

function toTTSLang(sttLang: string | null): string {
  if (!sttLang) return "en-IN"
  if (TTS_SUPPORTED_LANGS.includes(sttLang)) return sttLang
  return "en-IN"
}

export async function transcribeAudio(
  base64Audio: string,
  filename = "recording.webm"
): Promise<{ transcript: string; languageCode: string } | { error: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Not authenticated" }
    if (!rateLimit(`ai_voice:${user.id}`, 10, 60_000)) {
      return { error: "Too many requests — please wait a minute and try again." }
    }

    const buffer = Buffer.from(base64Audio, "base64")
    const result = await speechToText(buffer, filename)
    return {
      transcript: result.transcript,
      languageCode: result.language_code ?? "en-IN",
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Speech recognition failed"
    return { error: msg }
  }
}

export async function synthesizeSpeech(
  text: string,
  languageCode: string = "en-IN"
): Promise<{ audioBase64: string } | { error: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Not authenticated" }

    const lang = toTTSLang(languageCode)
    const result = await textToSpeech(text, lang)
    return { audioBase64: result.audioBase64 }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Speech synthesis failed"
    return { error: msg }
  }
}
