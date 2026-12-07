# Worli Dairy

Mobile-first milk subscription and delivery management application.

## Structure

- `apps/mobile` — React Native application (Expo)
- `apps/backend` — Node.js API (Express, MongoDB)
- `packages/shared` — Shared types and utilities

## Requirements

- Node.js
- npm
- MongoDB

## Setup

1. Install dependencies: `npm install`
2. Configure backend environment: copy `apps/backend/.env.example` to `apps/backend/.env`
3. Start MongoDB locally.
4. Start development: `npm run dev`

## Checks

- `npm run typecheck`
- `npm run build`
- `npm test -w @worli-dairy/backend`
