# DESIGN.md — SYCU Agency Admissions design system

## Direction

Calm institutional tool that shares the SYCUMAIN visual language: a navy
sidebar, warm gold accents, white cards on a cool light background and soft
shadows. Dense readable tables, one navy accent for primary actions, semantic
status colours shared by all roles. No decorative gradients or glass. Content
sits on white cards with hairline borders and one soft shadow tier. Light theme
is the default; the dark theme follows it.

## Tokens (CSS variables in `src/institutional.css`)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f4f6f9` | `#0b1220` | Page background |
| `--surface` | `#ffffff` | `#131c2b` | Panels, tables, top bar |
| `--surface-2` | `#f7f9fb` | `#182233` | Wells, table head, hover |
| `--surface-3` / `--well` | `#eef2f6` | `#1b2637` | Chips, segmented control |
| `--text` | `#131c26` | `#e7ecf3` | Body text |
| `--muted` | `#5c6979` | `#a3b0c2` | Secondary text (≥4.5:1) |
| `--line` / `--line-strong` | `#e3e8ef` / `#cbd5e1` | `#243247` / `#33445c` | Borders |
| `--accent` / `--accent-ink` | `#16416e` / `#fbf8f2` | `#8fb6e6` / `#0b1220` | Primary actions, selection |
| `--gold` | `#b18a4e` | `#d3b17a` | Sidebar selection mark, login accents |
| `--side-bg` | `#122742` | `#0a1424` | Sidebar background |
| `--amber` | `#8a5a12` | `#e4bd77` | Waiting on someone |
| `--sky` | `#1e4f8f` | `#8fb6e6` | In review / in progress |
| `--lime` | `#1a6b4f` | `#7fd0a9` | Accepted / done |
| `--coral` | `#a63a28` | `#f09a86` | Rejected / declined |

Status colour rule: neutral = draft/closed/superseded; sky = submitted, under
review, processing; amber = action required from someone; green = accepted,
confirmed, issued, registered; coral = rejected or declined.

## Type

One family stack (`--font`). Fixed rem scale: 12 / 13 / 14 body, 16 section
title (`.panel__title`), 20–24 page heading. Numerals tabular in tables. Body
measure 65–75ch for prose; tables may run wider but stay at 12.5–13px.

## Layout

- Desktop (≥1024px): fixed left sidebar 236px (role, section list, account at the
  foot); top bar 52px with breadcrumbs, notifications, language, account; content
  max-width 1440px with 24–32px gutters. Two-column detail pages: content
  (1.6fr) + context rail (1fr).
- Tablet (720–1023px): sidebar collapses into a drawer via the Menu button;
  two-column grids fall to one column.
- Mobile (<720px): single column, 16px gutters, full-width primary buttons,
  44px minimum touch targets, tables scroll horizontally inside their wrapper
  or switch to stacked rows via `.table--stack`.

## Components

- `.panel` — flat surface, 1px border, 12px radius, header with title/sub/actions.
- `.btn` — primary (accent fill), ghost (surface + border), danger (coral),
  focus ring 2px accent offset 2px, 150–200ms state transitions only.
- `.badge` — tones neutral/blue/amber/lime/red, small caps off, 11.5px.
- `.field` — label above, hint below, error text in coral, 36px controls.
- `.table` — sticky header, 38px row height, hover tint, clickable rows.
- `.seg` — segmented filter; `.toolbar` — filters and primary action on one row.
- `.modal` / `.drawer` — for protected focus only; inline forms preferred.
- Empty states: one sentence that teaches the next action.

## Motion

150ms ease-out on hover, focus, selection. No page-load choreography.

## Accessibility

Focus visible on every control, real labels, `aria-current` for active nav,
colour never the only signal (text label beside dot), contrast ≥4.5:1 for body.
