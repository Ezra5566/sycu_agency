# PRODUCT.md — SYCU Agency Admissions System

## What it is

An institutional admissions system for Shenyang City University (SYCU), School of
International Education. It manages international student recruitment through
approved agencies: from application to registration.

Mode: **Operate**. Users are in a task, every day. Familiar patterns win over
expression. Brand lives in precise details (typography, colour, status vocabulary).

## Users and roles

- **Admin** — full institutional control: agencies and accounts, rules and fees,
  config, exports, audit, payments, bulk notices.
- **Management** — admissions operations: review applications and documents,
  issue documents, confirm payments, track arrival and registration, edit
  admission settings except the payment account.
- **Agency** — staff of an external recruitment agency. They only see their own
  students. Many of them use phones. They need plain language and a clear "what
  to do next".

## Product truth

- A student application moves through: Draft → Submitted → initial review →
  documents → documents accepted → initial acceptance → pre-admission notice →
  payment requested → payment evidence → payment confirmed → formal admission →
  admission notice → provincial review → JW202 → arrival → registration.
- Rules (ages 18–30, country lists, fees, checklist, 15-day notice validity,
  two JW202 stages for 4.5-year undergraduate majors) come from the Spring 2027
  brochure and are configured, not hardcoded. The Spring 2027 window ends
  25 December 2026 and is closed by default.
- Payments are confirmed only by staff, never by a screenshot.
- Documents are private. Every preview and download is authorised and audited.
- Passport identity is the primary key. Student names are secondary.

## Interface goals

1. Staff see immediately what needs attention.
2. One student profile holds the complete admission history and the actions.
3. Document review shows the file beside the decision.
4. Payments are traceable: request, proof, reviewer, decision.
5. Agencies always know the next step.
6. Statuses have one colour vocabulary across all roles and pages.

## Constraints

React 18 + Vite, Node, PostgreSQL authoritative, Docker deployment, three roles,
English and Chinese (zh) locales with RTL-safe layout, desktop-first for staff,
mobile-practical for agencies. Do not reset or reseed the live database.
