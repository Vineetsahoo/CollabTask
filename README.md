# CollabTask 2.0

Team chat and task tracking in one place, where any message can become a task.

- **Nothing gets lost:** promises in chat become dated tasks, decisions are kept with their project, and one page shows what changed while you were away
- **Teams:** roles, and invites by link, QR code or short code, for a whole team or one group
- **Chat:** groups, direct messages, replies, mentions, reactions, pins, files, formatting, polls, events, forwarding, send later, save and remind me, and catching up after a lost connection
- **Tasks:** boards with your own columns and fields, backlog, sprints, list, calendar, timeline and hill views, repeating tasks, templates, subtasks, linked tasks, comments, files
- **From outside:** request forms with a link and QR code, for people with no account
- **Together:** shared pages, check-ins, goals, workload
- **Every day:** home, my tasks, notifications, search, activity, time tracking, reports, workflows
- **Your account:** status, quiet hours, phone and desktop alerts, your data as a download, delete your account

**Not built yet:** Google sign-in, password reset by email, dark mode, voice and screen clips, and calls. See [the plan](docs/plan.md).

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

QR codes made on `localhost` only open on the same computer. To test with a phone on your Wi-Fi, set `PUBLIC_URL` in `.env` to your computer's network address, such as `http://192.168.1.20:3000`, then use `npm run build` and `npm start`.

## Before other people use it

1. Put your name and a contact address in `.env` as `OPERATOR_NAME` and `CONTACT_EMAIL`. The privacy policy and terms show them, and warn visitors while they are empty.
2. Have someone qualified read `/privacy`, `/cookies` and `/terms`. They describe what this code really does, but they aren't legal advice.
3. Use an https address. Alerts don't work on a phone without one.

## Checks

```
npm run check      # types
npm test           # server, against a temporary database
npm run test:e2e   # two people in two browsers
```

## Where things are

| Folder | What's in it |
|---|---|
| `apps/server/src` | Accounts, teams, chat, tasks, forms, pages, scheduled jobs, live updates, database tables |
| `apps/server/migrations` | Database changes. After editing `schema.ts`, run `npm run migration -w @collabtask/server` |
| `apps/web/src` | The screens |
| `packages/shared` | Input rules and data shapes used by both |

MIT licence.
