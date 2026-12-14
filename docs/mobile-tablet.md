# Phone and tablet responsive improvements

The shared layouts apply to Houseware and Cookers. No database, permission, navigation destination,
business calculation or submission behaviour changes are included.

## Behaviour

- The dashboard uses the dynamic viewport height below the desktop breakpoint. Its flex containers
  can shrink so wide tables scroll inside their own container, not across the whole page.
- Existing mobile navigation remains unchanged. Main content retains space for navigation and
  safe-area insets; viewport metadata supports notches and keyboards without disabling pinch zoom.
- Page actions stack below the heading on phones and portrait tablets; breadcrumbs wrap.
- Tables with five or more columns keep a readable minimum width below 1024px. Swipe horizontally
  inside the table to see every existing column; the region can also receive keyboard focus.
- Dialogs and sheets stay inside the available viewport and scroll when necessary.
- Shared inputs, selects and buttons have larger touch targets on coarse-pointer screens, including
  larger tablets. Input text is at least 16px to avoid focus zoom on iOS. Mouse/trackpad desktop
  density is unchanged.
- The chat panel fits narrow screens, and its text input can shrink beside the voice/send buttons.
- Finance aging buckets use two columns on phones. Summary card values use smaller type below the
  desktop breakpoint. The order-creation sheet footer wraps on narrow screens.

## Changed files

- `src/app/layout.tsx`
- `src/app/globals.css`
- `src/app/(dashboard)/finance/page.tsx`
- `src/components/layout/dashboard-shell.tsx`
- `src/components/layout/breadcrumbs.tsx`
- `src/components/shared/page-header.tsx`
- `src/components/shared/stat-card.tsx`
- `src/components/shared/ai-chat-widget.tsx`
- `src/components/ui/table.tsx`
- `src/components/ui/dialog.tsx`
- `src/components/ui/sheet.tsx`
- `src/components/ui/button.tsx`
- `src/components/ui/input.tsx`
- `src/components/ui/textarea.tsx`
- `src/components/ui/select.tsx`
- `src/components/orders/create-order-sheet.tsx`

## Validation

Browser checks use a localhost production build, simulated authentication, and read-only database
access with remote mutations blocked. Check viewport widths 320, 390, 768, 820, 844, 1024 and 1440px
on Orders, Inventory, Product Master, Finance and Costing in both sections, including a 844×390
landscape phone. Assert no page-level
horizontal overflow or crashes; open the order sheet and chat without submitting anything and
check their bounds. Inspect screenshots at phone and tablet sizes. This is emulation, not a
physical-device Safari/Android keyboard test.

Also check short landscape layouts, table swiping, dialog scrolling, safe areas, pinch zoom,
and keyboard-visible forms on real iOS/iPadOS and Android devices before rollout.
