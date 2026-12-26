# CollabTask 2.0 plan

26 December 2026. Status: phases 1 to 8 and 10 are built and tested on the `v2` branch, in the approved "Get it off the ground" design. Phase 9 (going online on Vercel, Render and Neon, all on free plans) is under way.

## 1. What we are building

One web app where a team talks and tracks its work, with every feature written by us. It does not connect to Slack, Microsoft Teams or Jira. It covers the same everyday jobs: group chat, direct messages, a Kanban board, a backlog, sprints and a full activity history.

**What makes it different:** nothing said in chat gets lost. A message can become a task today. Promises, decisions and missed work are caught too.

**Success means:**
- A new person can sign up, create a team and get a friend chatting with them without help.
- Everything on screen comes from the database. No invented people, numbers or messages.
- Two people on two devices see each other's messages and task moves without refreshing.
- Every button does something.

**Not in 2.0:** AI features, outside integrations, the desktop app. Google sign-in and password reset by email are left out for now, at your request.

## 2. How people use it

### Create an account
1. Open the landing page and choose **Create your account**.
2. Enter a name, email and password, and an organisation if you want. The password rules show as you type (see "Accounts and passwords"). Accept the terms.
3. Create a team (name and colour), or join one with an invite code.
4. You land in the team's first group, `general`. It is empty and offers three actions: invite people, write a message, create a project.

### Add friends to the team
1. Choose **Invite people**.
2. Share any of these. All three open the same invite:
   - a link
   - a QR code, shown full screen or downloaded as an image
   - an 8-character code
3. Your friend sees the team name and who invited them **before** joining.
4. They sign in or sign up, and return to the invite automatically.
5. They join. Everyone in the team sees them appear straight away.

### Share a QR code for one chat group
1. Open the group and choose **Share group**.
2. The QR code belongs to that group.
3. What happens when someone scans it:

| Who scans | Result |
|---|---|
| Already in the group | The group opens |
| In the team, not in the group | Added to the group |
| Has an account, not in the team | Added to the team as a Member, and to the group |
| No account | Signs up first, then the same as above |
| Invite expired, cancelled or full | A clear message, and who to ask for a new one |
| Approval is switched on | "Waiting for approval", and admins are notified |

### When the person you want is not there

| Situation | What CollabTask shows |
|---|---|
| Not in the team | "No one called Priya in this team." with an **Invite** button that opens the QR and link |
| In the team, not in the group | **Add to group** |
| In the group, but offline | "Offline, last seen 2 hours ago." The message is saved and waiting, with an unread count, when they return |

Search only covers people in your own team. It never reveals whether a stranger's email has an account.

### Turn a conversation into work
1. Hover over a message (long-press on a phone) and choose **Make task**.
2. The message fills in the title. Pick a project, person and due date.
3. The message now shows a small task card, such as `WEB-12 In progress`, that updates live.

## 3. Features

### Chat
- Public and private groups, one-to-one messages and small group messages
- Threads, reactions, mentions, edit, delete and pinned messages
- Images and files up to 5 MB
- Typing, online and last-seen status, unread counts, "seen" in direct messages
- Failed messages stay visible with **Try again**

### Tasks, in the way Jira works
- **Projects** with a short key, so tasks are numbered `WEB-1`, `WEB-2`
- **Types:** Task, Bug, Story, and Epic to group others
- **Fields:** status, priority, assignee, reporter, labels, due date, estimate, subtasks, files, comments
- **Board:** drag cards between columns, by mouse, touch or keyboard. Columns can be renamed, added, reordered and given a work limit
- **Backlog and sprints:** plan, start and complete a sprint. Unfinished tasks go to the backlog or the next sprint
- **List view:** sort, filter, change several tasks at once
- **Links:** blocks, is blocked by, relates to

### Activity: every change listed
Each change is saved together with its history entry, so the history cannot drift from the truth. An entry holds who, what, the old value, the new value and when.

> Asha moved WEB-12 from To do to In progress, 10:42
> Ravi changed the due date from 3 Jan to 5 Jan, 10:45

(Names here are only to explain the format.)

It appears in three places: on each task (All, Comments, History), on each project, and as a team feed. All three can be filtered by person, type and date.

### Daily use
- **Home:** my tasks, due soon, unread mentions
- **Notifications:** mentions, assignments, replies, join requests, due dates
- **Search** (Ctrl+K): messages, tasks, people, groups, limited to what you may see
- **Time tracking:** timer or manual entry on a task
- **Workflows:** simple rules, such as "when a task is done, tell the group"
- **Reports:** completed work, sprint burndown, time by person and project. If there is no data, it says so

### Accounts and passwords
- **Length:** 15 to 128 characters. Spaces and any language are fine.
- **Refused:** very common passwords, your own name or email, and the same bit repeated.
- **Not asked for:** a capital, a number or a symbol. Current NIST guidance advises against those rules, because length protects better.
- The server checks the same rules as the screen, at sign-up and when changing a password.
- **Organisation** is optional, and can be changed later.
- **Your account** page: change name, organisation, password and status, set quiet hours and alerts, download your data, delete your account.
- **Recovery code.** Each person can save a code that lets them back in once if they forget their password. There is no reset by email: Render's free plan blocks sending mail.

### Policies
- **Privacy policy, cookie policy and terms** are on every public page and at sign-up. The server keeps the date and version each person accepted.
- One necessary sign-in cookie, no tracking. So there is no cookie banner.
- They need your name and a contact address before going online, and a lawyer should read them.

### New features (built)
We wrote each one ourselves; the other apps are only where the idea comes from.

#### Our own ideas
| Feature | What it does |
|---|---|
| **Promises** | Someone writes "I'll do it by Friday". The app offers to make it a task with their name and that date, and reminds them if it slips. It only suggests; the person decides. It uses simple word rules, not AI |
| **Decisions** | Mark a message as "We decided this". Each project keeps a list of what was decided, by whom and when, linked to the message |
| **While you were away** | One short page on return: what was decided, what got done, and what needs you |

#### Better chat
| Feature | Seen in | How ours works |
|---|---|---|
| Send later | Slack, Teams | Pick a time. Edit or cancel it before it goes |
| Save and remind me | Slack | Save any message, with an optional reminder. Saved items sit on Home |
| Polls | Teams, WhatsApp | Ask in any group and see votes live. The winning answer can become a Decision |
| Voice and screen clips | Slack | Record up to 5 minutes of voice or 1 minute of screen in the message box, and play it in chat |
| Status and quiet hours | Slack, Teams | "In class until 3", and no alerts during hours you choose |
| Mute and alert choices | Slack, Discord | For each group: everything, mentions only, or nothing |
| Phone and desktop alerts | Slack, Teams | Alerts when the app is closed, for people who allow them |
| Text formatting | Slack, Teams | Bold, lists, quotes and code |
| Sidebar sections | Slack | Star groups and sort them into your own sections |
| Forward a message | Teams, WhatsApp | Only to places you belong to. A private group's message shows a warning first |

#### Better planning
| Feature | Seen in | How ours works |
|---|---|---|
| Calendar view | Asana, Trello | Tasks by due date. Drag one to change its day |
| Timeline view | Asana, Jira | Tasks as bars, showing which one blocks another |
| Repeating tasks | Asana | Daily, weekly or monthly. Finishing one creates the next |
| Project templates | Asana, Trello | Start from a ready-made board, or save your own |
| Custom fields | Asana, Jira | Add your own text, number, date or choice to tasks |
| Request form | Asana, Jira | A link and QR code. What people send arrives as tasks to review |
| Workload | Asana | Who has too much this week, counted from real tasks |
| Goals | Asana | A goal links to projects and moves as their tasks finish |

#### Better teamwork
| Feature | Seen in | How ours works |
|---|---|---|
| Shared pages | Slack canvas, Notion | Notes that a group or project writes together, with live task cards inside |
| Automatic check-ins | Basecamp | Ask "What did you finish today?" on a schedule. Answers collect in one place |
| Hill chart | Basecamp | People drag work over a hill: still working it out, or just finishing. Ours uses balloons over a hill |
| Events | Teams, Discord | Date, place and who is coming, posted in the group |
| Calls | Slack huddles, Teams, Discord | Voice, camera and screen sharing for up to 6 people, started from any group or direct message |

#### Added after looking at what people complain about
The most common complaint in Slack reviews is too many notifications, so these go further than the first plan:
- Each group starts at "only what needs me", not "every message"
- A status can hold your alerts until it ends
- Paused or missed scheduled jobs run once after a restart, not once per missed day
- Two people can save the same page, and both changes are kept

**Checks these need**
- Forms are open to strangers, so they have spam limits and never show team data.
- Forwarding, saved messages, decisions and the "away" page follow the same permission rules as chat. Moving something out of a private place asks first.
- Clips are recorded small enough for the 5 MB file limit, so they need no separate storage.
- Calls go straight between browsers, which is free. Some mobile and office networks block that, and then a call needs a relay server. The settings for one are there, but none is set up.

### Roles

| | Owner | Admin | Member | Guest |
|---|---|---|---|---|
| Chat in their groups | Yes | Yes | Yes | Yes |
| See public groups and projects | Yes | Yes | Yes | Only ones they are added to |
| Create groups, projects, tasks | Yes | Yes | Yes | No |
| Create invites | Yes | Yes | If allowed | No |
| Approve people, change roles, remove people | Yes | Yes | No | No |
| Delete the team | Yes | No | No | No |

## 4. Design

**Idea: get it off the ground.** Every project is a balloon in the sky. It rises as its tasks get done, so progress is something you see before you read a number.

| Colour | Hex | Use |
|---|---|---|
| Ink | `#0A1230` | Text and main buttons |
| Sky | `#1557EE` | Headers, links, charts |
| Lime | `#C5F82A` | The next step, and things that are done |
| Coral | `#FF5A36` | Unread, late, over the limit |
| Brick | `#B42508` | Errors and overdue text |
| Mist | Pale blue | Page background |

- **Type:** Archivo throughout. Wide and heavy for headlines, normal width for reading.
- **Objects:** inflatable balloons, a paper plane and a tick, made from the project's own images.
- **Motion** shows what changed: a balloon rises, a finished project takes off, a message becomes a card, a teammate's card glides across the board. It switches off for people who prefer reduced motion.

### Landing page
1. **Hero:** tick a task and its balloon rises. The plane crosses the sky as you scroll.
2. **Chat, invites and board:** each can be tried on the page. What a visitor types stays in their browser.
3. **Create your account.**

No fake customer logos, reviews or user counts.

### App layout
```
+------+--------------+---------------------------+-------------+
| Team | Home         | # general        Share    | Thread or   |
| list | Groups       |                           | task panel  |
|      | Messages     | messages                  |             |
|      | Projects     |                           |             |
|      | Activity     | [ Write a message ]       |             |
+------+--------------+---------------------------+-------------+
```
On phones this becomes one panel at a time with a bottom bar: Home, Chat, Projects, My tasks, More.

### UI libraries you mentioned

| Library | What I found | How I'd use it |
|---|---|---|
| prompt-kit | MIT licence, built on shadcn/ui, made for AI chat | Adapt its message box, chat container and file upload |
| HextaUI | Free components are MIT; HextaUI Pro is paid | Adapt free components such as menus and dialogs |
| assistant-ui | MIT licence, built around a person talking to an AI | Reference for scrolling and composer behaviour. Not installed: our chat is between people |
| Craftwork | Free packs may be used in apps, but not in a product you sell. Its component licence has separate rules I haven't read | Inspiration only |
| Higgsfield (I took "Hexfield" to mean this) | AI image and video. Its own pages disagree on commercial use of free output | Not needed: the hero is interactive, not a video |

Everything adapted is restyled to the design above, so it doesn't look like a collection of kits.

## 5. How it is built

| Part | Choice | Why |
|---|---|---|
| Website | React, TypeScript, Vite | You already use these |
| Server | Node with Fastify | One small server for the website, data and live updates |
| Live updates | Socket.IO | Handles groups and reconnecting |
| Database | PostgreSQL with Drizzle | Tasks, people and messages are closely related data |
| Accounts | Better Auth | Supports email/password and Fastify, so we don't write password security ourselves. Google can be added later |
| Alerts | Web Push (`web-push`) | Reaches a closed browser without a paid service |
| Board dragging | dnd kit | Replaces the old drag library |
| QR codes | `qrcode` | Made on our own server, so invite links never go to another service |

**Alternatives considered:** Supabase is quicker to start, but ties accounts, data and live updates to one company. Next.js with a separate live server means two things to run instead of one.

### Folders
```
apps/web        website: landing, sign-in, chat, tasks, activity, settings
apps/server     auth, teams, invites, chat, tasks, activity, search, live updates
packages/shared rules and data shapes used by both sides
tests           two-person browser tests
```

### Data
- **Accounts:** users, sessions, linked sign-ins (managed by Better Auth)
- **Teams:** teams, team members, invites, join requests
- **Chat:** channels, channel members (with last-read position), messages, reactions, files
- **Tasks:** projects, project members, columns, sprints, tasks, labels, links, comments, time entries
- **Newer features:** scheduled and saved messages, polls, events, check-ins, decisions, pages and their versions, goals, custom fields, templates, forms and requests, alert devices
- **Across everything:** activity, notifications

### Rules the code must follow
1. **Save first, then announce.** A message is stored before anyone is told about it.
2. **No lost or doubled messages.** Each message has an ID from the sender's device, so a retry can't post twice. Each channel numbers its messages in order, so a returning device asks for everything after the last number it has.
3. **Every request checks membership on the server,** including live connections, files and search. Removing someone disconnects them from that team's updates at once.
4. **Change and history are saved together,** or neither is.
5. **Moving a card** sends its new neighbours, and the server decides the position. Two people moving cards at once can't corrupt the order.
6. **Invites** are long random links that expire (7 days by default), can be limited, and can be cancelled. An invite never grants more than Member. Short codes are limited to a few tries per minute.
7. **Quiet hours only hold back the banner.** The notification and the unread count are always saved.
8. **If Google sign-in comes back,** it may join an existing account only if that account's email has been verified. Otherwise someone could register your email first and share your account.

### Known limits
- Scheduled messages, reminders and check-ins run inside the one server, every 15 seconds. If it is off, they go out when it starts again.
- Alerts on phones need the site to be online with https. On an iPhone, people must add it to the Home Screen first.
- Email addresses aren't verified, because there is no email service.
- Online status lives in one server's memory. Running several servers would need a shared store.
- Files are stored in the database, which is why the limit is 5 MB. Larger files need separate file storage.

## 6. Build steps

Each phase ends with something you can open and use.

### Phase 1: Accounts, teams and invites (done)
1. Create the `v2` branch and folders. `main` is not touched.
2. Set up the database and server, with a test database kept separate.
3. Build the colours, type and basic components.
4. Email and password sign-up, sign-in and sign-out.
5. Create a team; roles and member list.
6. Team invites by link, QR and code, with expiry, cancel and approval.

**Done when:** a second account scans a QR code, signs up and appears in the first person's member list without a refresh.

### Phase 2: Chat (done)
1. Groups and direct messages, with permissions.
2. Live sending, catching up after a lost connection, retry.
3. Typing, online status, unread counts.
4. Threads, reactions, mentions, edit, delete, pins, files.
5. Group QR codes, and the "not there, invite them" flow.

**Done when:** two browsers chat live, one goes offline, and it receives every missed message once, in order.

### Phase 3: Tasks and activity (done)
1. Projects, task numbers, task panel, comments.
2. Board with dragging and custom columns.
3. Backlog, sprints, list view, links.
4. Activity on tasks, projects and the team.
5. Make a task from a message, with the live card in chat.

**Done when:** a message becomes a task, moves to Done in one browser, updates in the other, and every step is in the history.

### Phase 4: Daily use (done)
1. Home and notifications.
2. Search.
3. Time tracking and reports.
4. Workflows.

**Done when:** each report number matches a count taken directly from the database.

### Phase 5: Landing page and polish (done)
1. Landing page with the interactive hero.
2. Phone layout, keyboard use, screen readers.
3. Loading, empty and error states on every screen.

**Done when:** every screen works at phone, tablet and desktop widths, and by keyboard alone.

### Phase 6: Nothing gets lost (done)
1. Promises.
2. Decisions.
3. While you were away.

**Done when:** a promise typed in chat becomes a dated task, a decision appears in its project's list, and someone returning sees both on one page.

### Phase 7: Better chat (done)
1. Save and remind me, send later, text formatting.
2. Mute, status, quiet hours, phone and desktop alerts.
3. Polls, forwarding, sidebar sections.

**Done when:** a scheduled message arrives once at the right time, and quiet hours stop alerts without hiding unread messages.

### Phase 8: Better planning and teamwork (done)
1. Repeating tasks, project templates, calendar view.
2. Custom fields, timeline, workload, goals.
3. Request forms with a QR code.
4. Shared pages, check-ins, events, hill chart.

**Done when:** someone without an account sends a form, it becomes a task, and it shows on the calendar.

### Phase 9: Check and go online
1. You test on a real phone, including dragging cards by touch.
2. Fill in your name and contact address, and have the policies checked.
3. Security review of the finished app: can one team reach another's data?
4. Put it online: the pages on Vercel, the server on Render, the database on Neon. Then try alerts and a call on phones.
5. Optional, later: Google sign-in, password reset by email.

**Done when:** someone on a different network scans your QR code and joins.

### Phase 10: Clips and calls (done)
1. Voice and screen clips.
2. Voice calls in a group or direct message.
3. Video and screen sharing.

**Done when:** two people on different networks talk and share a screen.

### Tests
- Permissions, invites, message order, card order and history get automatic tests, written alongside each feature.
- Two-person browser tests cover the "done when" line of each phase.
- Test accounts exist only in the test database.

## 7. What I need from you

| What | When | Without it |
|---|---|---|
| Docker Desktop open | Phase 1 | I can't run the database on your computer |
| A test on a real phone | Phase 9 | Touch is only tested in a phone-sized browser |
| Your name (or organisation) and a contact address, in `.env` | Phase 9 | The policies show a warning that the app isn't ready for the public |
| Someone qualified to read the policies | Phase 9 | They are a careful draft, not legal advice |
| A free Neon database, and its address in Render's settings | Phase 9 | The server can't start online |
| A call relay server (may cost money) | Optional | Calls fail between some mobile and office networks |
| Google keys, email service | When you want them | No Google button, no password reset by email |

### Images and assets
Whenever a screen needs an image, 3D object, illustration or photo that you could generate:

1. **Claude asks in the chat** and says what the image is for and where it goes.
2. **Claude gives the complete prompt in the chat**, ready to copy, with one prompt per image. It includes the subject, material, colours with hex codes, angle, light, framing, background, what to leave out, the size and the file name.
3. **You generate it** in ChatGPT or another tool and send the original file back.
4. **Claude fits it in:** cuts out the background if needed, makes the file smaller, places it, and checks it on desktop and phone.

Work doesn't stop while an image is being made. A temporary version holds its place, and Claude lists which ones are still temporary.

### Accounts and secrets
You put any key or secret in the local `.env` file yourself. Please don't paste it into chat.

**Hosting cost:** nothing, within limits. The server sleeps after 15 quiet minutes and takes about a minute to wake, and scheduled messages wait until then. Neon's free database holds 1 GB and doesn't expire. Daily use by a team needs Render's paid plan.

## 8. Skills

| Skill | Used for |
|---|---|
| Superpowers | Planning, tests first, debugging, checking before saying "done" |
| Ponytail | Keeping the code small |
| Frontend design, Emil design engineering, No AI design slop | The look, motion and final polish |
| Postgres best practices | Database design and speed |
| Webapp testing | Two-person browser tests |
| Security audit, authorization review | Phase 9, and invites in Phase 1 |

- **Caveman** only shortens my replies. It doesn't affect the app.
- **Extra skills:** I looked for live-chat skills online. The likely candidates had about 80 GitHub stars and automated scores, not real user reviews. I wouldn't install them: the official Socket.IO documentation covers the same ground.
- The rest of your skills cover unrelated work, such as slides, résumés and spreadsheets.

## 9. Sources
- [HextaUI](https://hextaui.com), [prompt-kit](https://www.prompt-kit.com), [assistant-ui](https://github.com/assistant-ui/assistant-ui), [Craftwork licence](https://craftwork.design/license)
- [Higgsfield on commercial use](https://higgsfield.ai/creator-hub/help-center/account/who-owns-my-generations-and-can-i-use-them-commercially)
- [How Jira shows issue history](https://confluence.atlassian.com/jirasoftwareserver/working-with-issues-939938901.html)
- [Socket.IO reconnecting](https://socket.io/docs/v4/connection-state-recovery), [Better Auth with Fastify](https://github.com/better-auth/better-auth/blob/main/docs/content/docs/integrations/fastify.mdx)
- [Render free plan limits](https://render.com/docs/free)
- Ideas for new features: [Slack huddles](https://slack.com/help/articles/216771908), [What's new in Teams](https://support.microsoft.com/office/d7092a6d-c896-424c-b362-a472d5f105de), [Asana features](https://help.asana.com/s/article/all-asana-features), [Basecamp check-ins](https://basecamp.com/features/automatic-check-ins), [Basecamp hill charts](https://basecamp.com/features/hill-charts). Not every "Seen in" entry was checked against that app's own help pages, so check the details before building each one.
- Passwords: [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)
- Cookies: [ICO guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/cookies-and-similar-technologies/)
- India's data protection rules: [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655). The main duties start around May 2027; sources differ on the exact day.
- What people say about chat apps: [Slack reviews on G2](https://www.g2.com/products/slack)
