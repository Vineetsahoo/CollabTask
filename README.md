<div align="center">
  <img src="docs/images/logo.svg" alt="CollabTask logo" width="96" height="96">
  <h1>CollabTask</h1>
  <p><strong>Get it off the ground.</strong><br>Team chat and task tracking in one place, where any message can become a task.</p>
  <p>
    <img alt="Node.js 24 or later" src="https://img.shields.io/badge/Node.js-24%2B-0a1230">
    <img alt="React 19" src="https://img.shields.io/badge/React-19-0a1230">
    <img alt="PostgreSQL 17" src="https://img.shields.io/badge/PostgreSQL-17-0a1230">
    <a href="LICENSE.md"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-c5f82a"></a>
  </p>
  <p>
    <a href="https://collab-task-two.vercel.app">Live site</a> |
    <a href="#features">Features</a> |
    <a href="#run-it-on-your-computer">Run it</a> |
    <a href="#put-it-online">Put it online</a> |
    <a href="docs/plan.md">Plan</a>
  </p>
</div>

![The front page: "Get it off the ground" over a sky with balloons that carry project cards](docs/images/landing.webp)

## Why CollabTask

Teams agree on things in chat, then forget them. CollabTask keeps both in one place:

- Someone writes "I'll do it by Friday", and the app offers to make it a task with that date.
- A decision is kept with its project, linked to the message where it was made.
- After a few days away, one page shows what was decided, what got done and what needs you.

It doesn't connect to Slack, Teams or Jira. Every feature is part of this app.

## Screenshots

These show the real app, filled with sample data.

| Home | Chat |
|---|---|
| ![Home, with each project as a balloon that rises as its tasks are done](docs/images/home.webp) | ![A group chat with an event that people can answer](docs/images/chat.webp) |
| **Board** | **Timeline** |
| ![A board with To do, In progress, Review and Done columns](docs/images/board.webp) | ![Tasks as bars over the days, with arrows between those that wait for each other](docs/images/timeline.webp) |

![The same Home at night: dark panels and glowing balloons over a night sky](docs/images/home-night.webp)

<p align="center">
  <img src="docs/images/phone-home.webp" alt="Home on a phone" width="30%">
  <img src="docs/images/phone-chat.webp" alt="A group chat on a phone" width="30%">
  <img src="docs/images/phone-board.webp" alt="A board on a phone" width="30%">
</p>

## Features

| Area | What you get |
|---|---|
| **Teams** | Roles, and invites by link, QR code or short code, for a whole team or one group |
| **Chat** | Groups, direct messages, replies, mentions, reactions, pins, files, formatting, polls, events, forwarding, send later, save and remind me |
| **Skies** | Day, golden hour, monsoon, night and a plain high-contrast one. It can follow your device or the sun |
| **Balloons** | 16 shapes in 7 colours and 8 for festivals. A small cloud shows late work, and goals rise in a hot-air balloon |
| **Stickers** | 20 with Puff the cloud, in two packs |
| **Profiles** | A photo from your gallery or camera, or a ready-made picture, a banner, a few words, and badges for helping the team |
| **Calls** | Voice, camera and screen sharing for up to 6 people, from any group or direct message. In the call: the group's chat, a shared whiteboard, notes that are sent to the group afterwards, a timer, raised hands, reactions, polls, dice, a random picker, noughts and crosses, camera looks, a low-data mode and keyboard shortcuts |
| **Recordings** | Up to 5 minutes of voice or 1 minute of your screen, played right in the chat |
| **Tasks** | Boards with your own columns and fields, backlog, sprints, list, calendar, timeline and hill views, repeating tasks, templates, subtasks, linked tasks |
| **From outside** | Request forms with a link and QR code, for people with no account |
| **Together** | Shared pages, check-ins, goals, workload |
| **Every day** | Home, my tasks, notifications, search, activity, time tracking, reports, workflows |
| **Your account** | Status, quiet hours, phone and desktop alerts, a recovery code, your data as a download, delete your account |

## Built with

| Part | Tools |
|---|---|
| Screens | React 19, Vite, Tailwind CSS, TanStack Query, React Router |
| Server | Node.js, Fastify, Socket.IO, Better Auth, Zod |
| Database | PostgreSQL with Drizzle |
| Calls | WebRTC, straight between browsers |
| Tests | Vitest, Playwright |

```mermaid
flowchart LR
  B[Browser] -->|pages and /api| V[Vercel]
  V -->|/api| R[Render: server]
  B <-->|live updates| R
  R --> N[(Neon: PostgreSQL)]
  B <-.->|calls| C[Other browsers]
```

## Run it on your computer

You need [Node.js 24](https://nodejs.org) or later and [Docker Desktop](https://www.docker.com/products/docker-desktop/), open.

```sh
npm install
npm run setup     # once: creates .env with a new secret
npm run db        # starts the database
npm run dev       # open http://localhost:3000
```

To run the finished version instead of the development one: `npm run build`, then `npm start`.

### Try inviting someone

1. Create an account and a team, then create a QR code and link.
2. Open the link in a private window, which acts as a second person.
3. Sign up there and join. Your friend appears in your first window by themselves.

QR codes made on `localhost` only open on the same computer. To test with a phone on your Wi-Fi, set `PUBLIC_URL` in `.env` to your computer's network address, such as `http://192.168.1.20:3000`, then use `npm run build` and `npm start`. Calls, recordings and alerts need an https address, so they only work on a phone once the app is online.

## Settings

They live in `.env` on your computer, and in the dashboard of your hosting service online. [`.env.example`](.env.example) explains each one.

| Setting | Needed | What it is |
|---|---|---|
| `PUBLIC_URL` | Yes | The address people open |
| `DATABASE_URL` | Yes | Your PostgreSQL database |
| `AUTH_SECRET` | Yes | At least 32 random characters |
| `OPERATOR_NAME`, `CONTACT_EMAIL` | Before others use it | Shown in the privacy policy and terms |
| `LIVE_URL`, `PROXY_SECRET` | With Vercel and Render | Connect the two safely |
| `TURN_URL`, `TURN_USERNAME`, `TURN_PASSWORD` | No | A relay for calls on strict networks |
| `SENTRY_DSN` | No | Where faults are reported. Names, addresses and anything people wrote are taken out first |

## Put it online

The pages run on Vercel, the server on Render and the database on Neon. All three have a free plan.

1. **Neon:** create a project in the region nearest your server, and copy its direct connection address (not the pooled one).
2. **Render:** create a free web service from this repository.
   - Build: `npm ci --omit=dev`
   - Start: `npm start`
   - Health check: `/api/health`
   - Settings: `NODE_VERSION=24`, plus the ones in the table above. `LIVE_URL` is the service's own address.
3. **Vercel:** import this repository, leave the root directory empty, and add the same `PROXY_SECRET`. If your Render address is different, change it in [`vercel.json`](vercel.json), where it appears three times.

**What the free plans mean**

- The server sleeps after 15 quiet minutes and takes about a minute to wake. Scheduled messages and reminders wait until then. While it is awake it only asks the database when something is due, so the database can sleep too.
- The database holds 1 GB, including files.
- Calls between some mobile or office networks need a relay, which isn't included.

### Nightly backup

[`backup.yml`](.github/workflows/backup.yml) copies the database every night, restores the copy into an empty database to prove it works, locks it with your password and keeps it on GitHub for 30 days. Add two secrets under Settings, Secrets and variables, Actions:

- `BACKUP_DATABASE_URL`: the direct Neon address
- `BACKUP_PASSWORD`: at least 20 characters. Keep it in a password manager too. Without it, nobody can open a backup, including you

In a public repository other people can download the locked file, so use a long random password. To open one: `gpg -d collabtask.gpg > collabtask.dump`, then `pg_restore --no-owner -d YOUR_DATABASE collabtask.dump`.

**Before other people use it**, fill in `OPERATOR_NAME` and `CONTACT_EMAIL`, and have someone qualified read `/privacy`, `/cookies` and `/terms`. They describe what this code does, but they aren't legal advice.

## Tests

```sh
npm run check      # types
npm test           # server, against a temporary database
npm run test:e2e   # two people in two browsers, with calls and recordings
```

GitHub runs all three on every pull request. The pictures were made with AI image tools for this project.

## Where things are

| Folder | What's in it |
|---|---|
| `apps/server/src` | Accounts, teams, chat, calls, tasks, forms, pages, scheduled jobs, live updates, database tables |
| `apps/server/migrations` | Database changes. After editing `schema.ts`, run `npm run migration -w @collabtask/server` |
| `apps/web/src` | The screens |
| `packages/shared` | Input rules and data shapes used by both |
| `docs` | The plan, and the images on this page |

## Licence

[MIT](LICENSE.md)
