# THE ARCHIVE

> A living map of everything worth knowing.

THE ARCHIVE is a local-first personal knowledge and discovery platform. It brings together notes, collections, links, search, media, and knowledge connections in one environment designed for deliberate exploration and long-term thinking.

## Features

- **Notes:** Create and manage a personal knowledge collection.
- **Collections:** Organise information into meaningful groups.
- **Search:** Search and retrieve stored knowledge.
- **Connections:** Discover relationships between notes.
- **Knowledge Graph:** Explore related ideas through an interactive graph.
- **Media:** Attach and manage local media.
- **Local-first storage:** Application data is stored locally using SQLite.

## Technology

| Layer | Technology |
|---|---|
| Runtime | Node.js 26.13+ |
| Package manager | npm 11.20+ |
| Backend | Fastify 5 |
| Database | SQLite (`node:sqlite`) |
| Frontend | React 19 |
| Build tooling | Vite 8 |
| Routing | React Router 7 |
| Data fetching | TanStack Query 5 |
| Graph visualisation | d3-force |
| Validation | Zod |

## Project structure

```text
the-archive/
├── assets/             # Shared assets and fonts
├── scripts/            # Development, migration and utility scripts
├── server/
│   └── src/
│       ├── db/         # Database connection and migrations
│       ├── lib/        # Core utilities
│       ├── repositories/
│       ├── routes/
│       └── services/
├── shared/             # Shared TypeScript definitions
├── web/
│   ├── public/         # Static assets and fonts
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── lib/
│       └── styles/
├── package.json
└── package-lock.json
```

## Requirements

- Node.js 26.13 or later
- npm 11.20 or later

## Getting started

Install dependencies:

```bash
npm install
```

Start the development environment:

```bash
npm run dev
```

The development environment starts:

- Web application: `http://127.0.0.1:5173`
- API server: `http://127.0.0.1:3000`

**Important:** The development launcher runs database migrations before starting the API and frontend. Back up any existing database before running it.

## Available scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API and Vite development server |
| `npm run typecheck` | Type-check server and frontend |
| `npm run migrate` | Apply pending database migrations |
| `npm run backup` | Create a database and media backup |
| `npm run restore` | Restore a backup into a scratch directory |
| `npm run test:urdu` | Run Urdu coverage checks |
| `npm run test:m0` | Run the original M0 verification sequence |

The migration and verification commands should be used with care when working with an existing personal database. Always maintain a verified backup before database operations.

## Data and backups

THE ARCHIVE is designed around local data ownership.

- The SQLite database and user media are local application data.
- Database files, media, backups, and development screenshots are excluded from version control.
- Database migrations are maintained as versioned SQL files.
- Existing migration files should not be rewritten after they have been applied.
- Maintain independent backups before performing migrations or other persistent database operations.

## Fonts and attribution

The interface uses locally hosted typefaces, including Literata, DM Sans, IBM Plex Mono, Space Grotesk, Noto Naskh Arabic, Noto Nastaliq Urdu, and Noto Sans Arabic.

Applicable font licence notices are included alongside the font files.

## Deployment

THE ARCHIVE is being prepared for public source-code hosting.

A production deployment requires a durable persistence strategy for SQLite and uploaded media. Serverless environments with ephemeral filesystems must not be treated as persistent storage.

## License

**UNLICENSED. All rights reserved.**

Public repository visibility does not grant permission to copy, modify, distribute, or commercially use this project.