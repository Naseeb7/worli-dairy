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
3. Start MongoDB as a replica set (transactions are required). For a local single-node replica set named `rs0`, initialize the replica set and use `mongodb://127.0.0.1:27017/worli-dairy?replicaSet=rs0` as `MONGODB_URI`.
4. Start development: `npm run dev`

## Checks

- `npm run typecheck`
- `npm run build`
- `npm test -w @worli-dairy/backend`
