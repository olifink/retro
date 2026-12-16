# Retro Board — Anonymous Agile Retrospective App

A lightweight, zero-dependency, RAM-only Docker web app for running anonymous agile retrospectives with your team in real time.

## Features

- **100% Anonymous & RAM-Only**: No accounts, no names, no database, and no disk persistence. Restarting the container or clicking **Reset** wipes everything cleanly.
- **ESVP Check-In Poll with QR Code**:
  - Participants scan the QR code (or open `/join`) to anonymously pick **Explorer**, **Shopper**, **Visitor**, or **Prisoner**.
  - Live vote counts and percentages update in real time over Server-Sent Events (SSE).
  - Participants can change their vote without double-counting; facilitators can optionally toggle **Hide Votes** (blind voting) until ready to reveal.
- **HHH (Helped, Hindered, Hypothesis) Board**:
  - Participants submit anonymous one-liners into **Helped**, **Hindered**, or **Hypothesis**.
  - Live grouped view on both the facilitator board (`/`) and participant devices (`/join`), with anonymous upvoting (`▲`), sorting, optional **Hide Cards** silent-brainstorm mode, and **Export Markdown**.
- **Elephant in the Room**:
  - A single, high-impact anonymous prompt (*"What is the big thing in the room everyone knows about, impacts the product, and nobody is talking about?"*) to catch organizational blockers HHH might miss.
  - Supports silent-brainstorm blind mode (**Hide Cards**), live upvoting (`▲`), sorting, and Markdown export.
- **Remember the Future**:
  - Participants anonymously submit headlines from 6 months out, followed by live upvoting (`▲`) and theme grouping (create/rename/delete theme groups and organize headlines live).
- **Facilitator Sync**: Switching between ESVP, HHH, Elephant in the Room, and Remember the Future on the facilitator board automatically brings participants along to the active activity (while still allowing them to switch tabs manually).

## Quick Start with Docker

### Using Docker Compose

```bash
docker compose up --build
```

Then open:
- **Facilitator / Projector Board**: `http://localhost:3000`
- **Participant View** (QR code target): `http://localhost:3000/join`

### Setting the QR Code URL for Phones on Your Wi-Fi / LAN

If you run the container on your laptop and open `http://localhost:3000`, phones scanning the QR code won't be able to reach `localhost`. You can either:

1. Pass `PUBLIC_URL` when starting the container:
   ```bash
   PUBLIC_URL=http://192.168.1.50:3000 docker compose up --build
   ```
2. Or click **Customize QR base URL** directly inside the QR panel on the facilitator screen.

### Using Prebuilt Image from GitHub Container Registry

```bash
docker run --rm -p 3000:3000 -e PUBLIC_URL=http://192.168.1.50:3000 ghcr.io/olifink/retro:latest
```

### Using `docker build` & `docker run`

```bash
docker build -t retro-board .
docker run --rm -p 3000:3000 -e PUBLIC_URL=http://192.168.1.50:3000 retro-board
```

## Local Development (No Docker Required)

Requires Node.js 20+. Zero external npm packages to install:

```bash
npm start
```

Run tests:

```bash
npm test
```

## API Overview

| Method & Path | Purpose |
| --- | --- |
| `GET /` | Facilitator / projector board |
| `GET /join` | Mobile-first anonymous participant view |
| `GET /api/state` | Current anonymized session state snapshot |
| `GET /api/events` | Server-Sent Events (SSE) live state stream |
| `GET /api/qr?url=...` | Generates a crisp SVG QR code for the given URL |
| `POST /api/esvp/vote` | Cast or update an anonymous ESVP vote |
| `POST /api/hhh/items` | Add an anonymous HHH one-liner |
| `POST /api/hhh/items/:id/upvote` | Toggle an anonymous upvote on an HHH item |
| `DELETE /api/hhh/items/:id` | Delete own item (or any item as facilitator) |
| `POST /api/session/config` | Switch active activity, toggle blind mode, or rename title |
| `POST /api/session/reset` | Reset `esvp`, `hhh`, or `all` in-memory state |
| `GET /api/health` | Container health check |
