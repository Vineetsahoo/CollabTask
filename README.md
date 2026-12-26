# CollabTask 2.0

Team chat and task tracking in one place, where any message can become a task.

- **Teams:** roles, and invites by link, QR code or short code, for a whole team or one group
- **Chat:** groups, direct messages, replies, mentions, reactions, pins, files, unread counts, and catching up after a lost connection
- **Tasks:** boards with your own columns, backlog, sprints, list view, subtasks, linked tasks, comments, files
- **Every day:** home, my tasks, notifications, search, activity, time tracking, reports, workflows

**Not built yet:** password reset by email, and dark mode. See [the plan](docs/plan.md).

## Run it

You need [Node.js 24](https://nodejs.org) or later and [Docker Desktop](https://www.docker.com/products/docker-desktop/), open.

```
npm install
npm run setup     # once: creates .env with a new secret
npm run db        # starts the database
npm run dev       # open http://localhost:3000
```

To run the finished version instead of the development one: `npm run build`, then `npm start`.

## Try inviting someone

1. Create an account and a team, then create a QR code and link.
2. Open the link in a private window, which acts as a second person.
3. Sign up there and join. Your friend appears in your first window by themselves.

QR codes made on `localhost` only open on the same computer. To test with a phone on your Wi-Fi, set `PUBLIC_URL` in `.env` to your computer's network address, such as `http://192.168.1.20:3000`, then use `npm run build` and `npm start`. Google sign-in won't work at that address.

## Turn on Google sign-in

1. In [Google Cloud](https://console.cloud.google.com/apis/credentials), create an OAuth client ID of type **Web application**.
2. Add this authorised redirect URI: `http://localhost:3000/api/auth/callback/google`
3. Put the client ID and secret in `.env` and restart. The button then appears.

## Checks

```
npm run check      # types
npm test           # server, against a temporary database
npm run test:e2e   # two people in two browsers
```

## Where things are

| Folder | What's in it |
|---|---|
| `apps/server/src` | Accounts, teams, chat, tasks, reports, live updates, database tables |
| `apps/server/migrations` | Database changes. After editing `schema.ts`, run `npm run migration -w @collabtask/server` |
| `apps/web/src` | The screens |
| `packages/shared` | Input rules and data shapes used by both |

MIT licence.
