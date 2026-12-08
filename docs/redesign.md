# Redesign: "the shelf"

Working notes for the `feat/redesign` branch. Update them as passes land.

## Brief

PDFShelf is one person's local document library: course readers, lab assignments, slides,
receipts. The main job is **find a document and open it**; organizing, annotating and filling
forms come next. The old UI was stock shadcn (system font, Tailwind blue, a bordered card grid),
so it worked but looked like any admin template.

## Idea

The name already says it: documents stand **on shelves**. Each grid row is a shelf ledge. Pages
sit on it at their real shape (landscape slides are wide, A4 is tall), bottom-aligned with a small
contact shadow, and the name sits below the ledge like a label. That is the one bold move.
Everything else stays quiet so the pages, which are the real content, carry the colour.

## Tokens

Colour (default "Ink" palette, light / dark):

| Name         | Light     | Dark      | Use                                       |
| ------------ | --------- | --------- | ----------------------------------------- |
| Page         | `#FFFFFF` | `#FFFFFF` | PDF pages only (always white)             |
| Reading room | `#F3F4F6` | `#1E2024` | main background, toned so pages stand out |
| Bookcase     | `#EAECEF` | `#191B1F` | sidebar, tab strip                        |
| Shelf        | `#D3D7DD` | `#34383F` | ledge top face; front edge a step darker  |
| Graphite     | `#1D2127` | `#EDEFF2` | text                                      |
| Ink          | `#33449A` | `#9DADF2` | primary actions, focus, selection         |

The other palettes still work: they set `--accent-*` and neutrals as before. The shelf tokens
come from the neutral hue, so they follow every palette.

Type:

- **Atkinson Hyperlegible Next**: all UI text. Designed for legibility (distinct I/l/1, open
  apertures), which suits a reading tool and the high-contrast theme.
- **Literata**: view titles, the app name and empty states. It is a serif designed for long
  on-screen reading (e-books), so it ties the chrome to the reading the app is for.
- Scale: 12 / 13 / 14 / 17 / 22 px. Titles 22 px Literata 600; labels 13 px; meta 12 px.
- Sentence case everywhere. No all-caps labels and no eyebrows.

Layout (library):

```
┌ bookcase ─────┬─────────────────────────────────────────────────────┐
│ PDFShelf      │ All documents   17 documents     [search] [▦≡] [+]  │
│               │                                                     │
│ All documents │   ▯    ▯    ▭▭   ▯    ▯    ▯                         │
│ Uncategorized │ ▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔ ← ledge        │
│               │  Name  Name  Name  Name  Name  Name                 │
│ Categories  + │  5 p.  …                                            │
│ ▌ computer…   │                                                     │
```

Left-aligned everywhere. Pages are centred on their slot horizontally and sit flush on the ledge.

## Principles

1. Pages are the colour. Chrome is neutral; the accent is for actions and selection only.
2. The shelf is the only ornament. No gradients, no card borders around documents.
3. Motion only answers the user (selection, drag, opening). Nothing animates on load.
4. Keep the token rules from `CLAUDE.md`: plain `oklch()` tokens, all strings through `t()`,
   no hard-coded UI colours. `theme-contrast.test.ts` must stay green.

## Review against the brief

- First draft kept a white background with bordered cards and only swapped the font and accent.
  That is the template look again, so the background became a toned "reading room" and the cards
  were replaced by the shelf.
- I considered a warm paper background with a serif. That is the most common generated look and
  the app already has a `paper` palette, so the default stays cool and neutral.
- I considered a highlighter-yellow selection, which is on-topic for an annotator. It would be a
  second bold element competing with the shelf, so selection keeps the accent token.

## Passes

1. **Foundation + library** (this pass): fonts, default palette, shelf tokens, library header,
   shelf grid, empty state, sidebar type.
2. Viewer: toolbar, thumbnail rail, canvas, tab strip.
3. Dialogs and menus: organizer, export, backup, shortcuts sheet.
4. List view, context menus, toasts; logo refresh to match the palette.
