# Case Diary design system: "Clear & Calm"

This is the single source of truth for how the Android app (`apps/mobile`) and the web portal (`apps/web`) look and
behave.

**Audience.** Advocates and their clerks, many aged 50 to 75 or more. They may have reading glasses, less steady
hands, and little patience for app jargon. They use the app every day and know the legal words (Vakalatnama,
Jawabdawa), but not words like "queue", "toggle" or "sync".

**Goals.** The app should be easy to read at arm's length, hard to tap wrongly, and never leave the user unsure what
to do next. It should look modern and calm, with no clutter.

## 1. Principles
1. **Big and high-contrast.** Body text is 17 pt or larger. No text is lighter than slate-600 on white (7:1 or
   better).
2. **One clear next step.** Each screen has a single primary action: one solid blue button. Every other button is
   outlined or plain.
3. **Words, not just icons.** Every icon in navigation and on buttons has a visible text label. The only icon-only
   buttons allowed are Close/Back, and they must have an accessibility label.
4. **Plain language.** Use "Add new case", not "Create". Use "Reminders", not "Notifications". Use "Work to do", not
   "Queues". Keep the legal words. Name the action on its button: "Mark as received", not "Confirm".
5. **Status is never colour alone.** Always show an icon plus a word, e.g. a red alert icon and "Overdue 12 days".
6. **Forgiving.** Ask before anything destructive or hard to undo, say exactly what will happen, and allow Undo where
   possible. Messages stay up long enough to read (6 s).
7. **Calm.** Flat white cards on a soft grey background, generous spacing, few borders and no gradients. Motion is
   minimal (≤200 ms) and is switched off when reduced motion is on.
8. **Respect the user's text size.** Never disable font scaling. Layouts must wrap, not clip, at 130% system font. Use
   `minHeight` instead of fixed `height` on anything that contains text.

## 2. Colour tokens (light theme only; dark mode is out of scope)
| Token | Hex | Use |
|---|---|---|
| primary | `#1D4ED8` | primary buttons, links, active nav, focus ring (6.7:1 on white) |
| primaryPressed | `#1E40AF` | pressed or hover state of primary |
| primarySoft | `#EEF3FF` | active nav background, selected rows, info panels |
| text | `#0F172A` | all main text |
| textSecondary | `#334155` | secondary text, labels |
| textMuted | `#475569` | meta lines, captions (the lightest colour any text may be) |
| placeholder | `#64748B` | input placeholders only |
| bg | `#F4F6F9` | screen background |
| surface | `#FFFFFF` | cards, sheets, inputs, header |
| border | `#CBD5E1` | card and input borders, dividers (visible, not hairline-faint) |
| borderStrong | `#94A3B8` | outlined buttons, focused input border |
| success / successSoft | `#15803D` / `#ECFDF3` | received, done, connected |
| warning / warningSoft | `#B45309` / `#FFF7E6` | waiting, needs a decision |
| danger / dangerSoft | `#B91C1C` / `#FEF2F2` | overdue, delete, errors |
| info / infoSoft | `#1D4ED8` / `#EEF3FF` | tips |
| overlay | `rgba(15,23,42,0.55)` | modal scrim |

## 3. Type
System fonts only: Roboto on Android, `system-ui` on the web. The portal is served offline from the phone, so there
are no web fonts. Weights are 400 for body, 600 for labels and buttons, and 700 for headings and big numbers.

| Role | Mobile (dp) | Web (rem at 18 px root) | Line height |
|---|---|---|---|
| caption (minimum anywhere) | 15 | 0.8125rem ≈ 14.6 px (`text-sm`, never `text-xs`) | 1.4 |
| body | 17 | 1rem = 18 px (`text-base`) | 1.5 |
| bodyLarge / list title | 19 | 1.125rem | 1.4 |
| title (section, card heading) | 22 | 1.25–1.375rem | 1.3 |
| headline (screen title) | 26 | 1.75rem | 1.25 |
| display (dashboard numbers) | 34 | 2.25rem | 1.1 |

Use tabular figures (`fontVariant: ['tabular-nums']` / `tabular-nums`) for counts, dates and days pending.

## 4. Spacing, shape, touch
- **Spacing** is on a 4/8 grid: 4, 8, 12, 16, 20, 24, 32, 40. Screen padding is 16 on mobile and 24–32 on web. Card
  padding is 16–20. Gaps between cards are 12–16.
- **Radius:** 12 for cards and sheets, 10 for buttons and inputs, 999 for chips and pills.
- **Touch targets:**
  - primary button height 56
  - other buttons at least 48
  - list rows at least 72
  - inputs 54
  - gap between tappable things at least 8
  - Small icons get `hitSlop` up to 48.
- **Elevation:** cards are flat, with a 1 px `border` and no shadow. Only sheets, menus and dialogs get one soft
  shadow.

## 5. Components
- **Buttons.** Variants are primary (solid blue), secondary (white with a borderStrong outline and primary text),
  plain/ghost (primary text), and danger (solid red, only for the final destructive confirm).
  - Always use icon (20) plus label, 17 / 600.
  - On mobile, the main action of a screen is full width and sits at the bottom of the content or in a sticky footer.
  - Show a spinner and the disabled state while busy.
- **Lists of cases.** Each case is one card-row with:
  - line 1: case title (19 / 600, up to 2 lines)
  - line 2: claimant · company (15 / textMuted)
  - line 3: case code and a status chip
  - The chevron sits on the right, and the whole row is tappable.
  - No dense multi-column rows on mobile.
- **Status chip.** Pill, 15 / 600, icon (16) plus text, soft background with strong foreground. Overdue is
  danger-soft with an alert icon and "Overdue · 12 days". Waiting is warning. Done is success.
- **Forms.**
  - The label is above the field (15 / 600 / textSecondary). Mark required fields with the word "(required)"; mark
    optional ones with "(optional)" only when that helps.
  - Inputs are 54 tall, 17 text, with a 1.5 px border that turns primary at 2 px on focus.
  - Helper text goes under the field. The error goes under the field in danger, with an alert icon and a sentence
    that says how to fix it.
  - Group long forms into titled sections.
- **Dialogs and confirmations.**
  - The title is a plain question: "Mark Vakalatnama as received?"
  - The body says one sentence about what happens.
  - Buttons: [Cancel] (secondary) and [Mark as received] (primary, or danger if destructive). They are side by side
    on web and stacked full width on mobile, with the action on top.
- **Toasts / snackbars** last 6 s and show an icon plus a sentence. Undo appears where available.
- **Empty states** have an icon (48, textMuted), a title (19 / 600), one helpful sentence, and one button.
- **Loading.** Show skeletons for lists and a centred spinner with a sentence ("Loading cases…") for whole screens.

## 6. Navigation
- **Mobile bottom tabs** (5): **Home** · **Cases** · **Work to do** · **Reminders** (with unread badge) · **More**.
  - Icons are 26 outline (filled when active).
  - Labels are 13 / 600 and always visible. The bar is at least 64 tall plus the safe area.
  - The active tab is primary with a soft pill behind the icon.
- **Mobile headers** are white (surface) with dark text, a 22 / 700 title, and a 1 px bottom border. No navy bars.
  Back has a visible chevron.
- **Web.** A left sidebar of 260 px on wide screens; below 1024 px it becomes a drawer opened by a labelled "Menu"
  button.
  - Items are 48 tall with icon and label.
  - The active item has a primarySoft background, primary text and a 4 px left bar.
  - Group headings are 13 / 700 uppercase textMuted.
  - The top bar holds a big search box (54 tall, "Search by name, case no., claim no., vehicle…"), the "Text size"
    control, Reminders and the user menu.
- **Text size control (web).** A labelled "Text size" control with three options: Normal, Large, Extra large. They
  map to `html` font-size 112.5% (18 px), 125% and 137.5%. Store the choice in `localStorage`
  (`cms.textScale`) and apply it before the first paint with a class on `<html>`, set from an inline script that is
  already covered by the CSP hash list, or from the root layout.
- **Mobile text size** follows Android's system font size. Do not cap it.

## 7. Screen patterns
- **Home / Dashboard.**
  1. Greeting ("Good morning, Adv. Sharma") with today's date.
  2. If anything is overdue, a danger-soft attention card: "**5 cases are overdue**", "Tap to see them", and a
     button.
  3. **Work to do**: one big row per queue, with icon, label (19 / 600), the plain description from
     `QUEUE_DESCRIPTIONS` (`@cms/shared`), and the count big on the right (28 / 700). Tapping opens the queue.
  4. A full-width primary **Add new case** button.
  5. "Recently updated" (5 rows).
  6. Notices (backup warning, web portal) as calm info cards below.

  Charts are secondary on the web (below the fold).
- **Queues / lists.** Title, one-line description, search, then case rows. Each row's main action is a labelled
  button in the row on web ("Mark received"). On mobile it is on the case screen, plus a long-press menu.
- **Case detail.**
  - The header card shows title, case code, company, claimant, and a "Current stage" summary in words.
  - The **next action** for the case is one big primary button ("Mark Vakalatnama received").
  - Then tabs (Overview · Documents · History), each with a visible text label at least 48 tall.
- **Tables (web).**
  - Rows at least 56 tall. Text is `text-base`, and the first column is bold and a link.
  - Header cells are 15 / 600 on a slate-50 background. No text in the table is smaller than `text-sm`.
  - Pagination uses big "Previous" / "Next" buttons with "Page 2 of 6".

## 8. Accessibility checklist (both apps)
- Contrast: 4.5:1 minimum for all text; aim for 7:1 for body text. Focus ring is 3 px primary with a 2 px offset (web).
- `accessibilityLabel` / `aria-label` on every icon-only control. Headings carry the `header` role / `h1`–`h3` in
  order.
- No information by colour alone. Errors are announced (`role="alert"` / `accessibilityLiveRegion`).
- Works at 130% (mobile) and at "Extra large" (web) without clipping or horizontal scroll at 375 px wide.
- Honour reduced motion.
