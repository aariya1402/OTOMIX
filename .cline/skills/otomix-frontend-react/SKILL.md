---
name: otomix-frontend-react
description: Use when building or modifying React 19.2 frontend components, Redux state, MixPlan generator UI, catalog, two-column selector, waveform canvas, or Mix Preview in packages/ui.
---

# OTOMIX Frontend React Skill

Use this skill when working on the React/Redux frontend (packages/ui), MixPlan generator UI, catalog, two-column selector, waveform canvas, or Mix Preview.

## Tech Stack

- **React 19.2** with modern hooks: `use()`, `useFormStatus`, `useOptimistic`, `useActionState`, `useEffectEvent()`, `<Activity>`, `cacheSignal`
- **TypeScript** with strict mode
- **Redux Toolkit** for state management (normalized library, ordered queue)
- **Vite** build tool
- **Vitest** + React Testing Library for tests
- **ESLint + Prettier**

## Key Patterns

### React 19.2 Features
- `ref` as prop (no `forwardRef` needed)
- Context without Provider (render `<Context value={}>` directly)
- Ref callbacks with cleanup functions
- Document metadata (`<title>`, `<meta>`, `<link>`) directly in components
- `useDeferredValue` with initial value
- `<Activity>` component for state preservation across navigation
- `cacheSignal` for aborting cached fetches on cache expiration

### State Management
- Normalized library state in Redux
- Ordered queue state
- Two-column selector UI with skeleton and empty states
- Starter Track warning component

## MixPlan Generator

- Weighted recommendation algorithm
- Tie-breaks for track selection
- Vocal-gated offsets
- PlanTransition calls to DSP port
- Waveform canvas overlays for vocal zones and pre-kick offsets

## Mix Preview

- Wired to Runtime Observer through DSP port
- Real-time playback with drift compensation

## File Conventions

- Functional components with hooks only (no class components)
- `'use client'` directive for client components
- TypeScript interfaces for all props, state, return values
- Discriminated unions for variant props
- Error boundaries for graceful error handling
- WCAG 2.1 AA accessibility (ARIA, semantic HTML, keyboard navigation)

## When to Use

- Building or modifying React components in packages/ui
- Working on MixPlan generator or catalog endpoints
- Implementing waveform canvas overlays
- Wiring Mix Preview to Runtime Observer
- Adding Redux state slices or selectors