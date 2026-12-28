# Family Planner – daily support for parents who live far away

A small web app for adult children who look after parents in another city or country.

**[Try the live demo](https://parent-planner.parent-planner.workers.dev/demo)**: a sample family, nothing is saved on the server and no emails are sent.

![Family Planner: one person's day with the parents' local times next to each task](docs/screenshot.png)

- **Type it the way you'd say it:** "Mom's BP tablet every day 8am her time, call Mom Wed and Sun 7pm my time". The planner's own sentence reader (plain rules, no outside AI, nothing leaves the app) turns it into tasks in the right time zones, and you check them before saving. If it isn't sure, it asks. "Add milk and eggs to groceries" goes to a shared list, and anything without a day or time becomes a to-do.
- **Every person sees their own day** in their own time zone, with the other person's time next to each item ("8:30 PM · 8:00 AM for Mom").
- **Email reminders** go to whoever needs them, at the right moment or ahead of time (10 min, 1 hour, 1 day).
- **Fixes spelling and learns:** "tomorow" is read as tomorrow (and it says so), but medicine names and doses are never touched. It remembers your corrections: nicknames, usual times and which list things go on. You can see and delete all of it. A remembered medicine time always needs a tick.
- **Notifications on phones and computers**, with a Done button, and a **missed-task alert**: if a tablet isn't checked off within, say, 30 minutes, the family is told.
- **A morning plan email** for each person.
- **Shared lists** for groceries and to-dos that need no time or reminder. Everyone in the family adds to and checks off the same lists.
- **Installs like an app** on Android, iPhone and computers (a PWA: `manifest.webmanifest` + `sw.js`), with no app store.
- A check list for each day, so you can see what's done.
- **Anyone can sign up:** pick a family name and a family password. Everyone in the family logs in with those two, no email needed. Emails are only for reminders. Each family gets its own private planner and can invite parents and siblings.

## How it works

| Part | What it does |
|---|---|
| Cloudflare Worker (`src/index.ts`) | Serves the page and a small JSON API, and runs every minute (cron) to send what's due |
| Cloudflare D1 (SQLite, `migrations/`) | Accounts, one private planner per family, sessions, a "sent" log so nothing goes out twice, and daily usage counters |
| `src/schedule.ts` | Time-zone math (DST safe) for occurrences, reminders and agendas, with unit tests |
| `src/lists.ts` | Shared lists: add, check, clear and delete, with unit tests |
| `src/parse.ts` | The sentence reader: people, times, days, dates and time zones, with tests |
| `src/spell.ts`, `src/learn.ts` | Spelling help and the family's own memory, with tests |
| `src/push.ts` | Web Push written from scratch on WebCrypto (RFC 8291 encryption, VAPID), checked against the RFC's example |
| `src/email.ts` | Brevo transactional email API (free tier, 300 emails/day) |
| `web/` | The planner screens in React (Vite): today, calendar, appointments, lists, tasks and people. Built into one page in `web/dist` |

### Accounts, privacy and abuse protection

- **Family name + family password login:** passwords are stored as salted PBKDF2-SHA256 hashes, 10 wrong tries locks that family name for the day, and family names are unique. "Forgot password?" emails a one-time link (30 minutes) only to people in that planner who confirmed their email; a reset logs out every device, and changing the password logs out every other device. Only SHA-256 hashes of link tokens and session cookies are stored; the session cookie is HttpOnly, Secure and SameSite.
- **Every family is isolated:** each request loads only the signed-in family's planner, and every ID is validated on the server.
- **Consent before email:** people you add get a single invitation and nothing else until they tap "Yes, send me reminders". Every email has a one-click "Stop these emails" link.
- **Limits keep it on free tiers:** login emails per address and per network, emails per family per day, a global daily email cap under Brevo's 300/day, and a maximum number of families (see `[vars]` in `wrangler.toml`).
- **Nobody's changes get lost:** a save only goes through if the planner hasn't changed since it was read; otherwise it is redone on the newest copy. Edits to people are merged field by field (`src/people.ts`).
- **Browser protections** (`src/security.ts`): HTTPS only, a content security policy that allows only the page's own script, and no embedding in other sites.
- **Delete my account** removes the family's planner, people, tasks and sessions.

## Run it

```bash
npm install
npm test                 # time-zone and reminder tests
echo DEV_PRINT_EMAILS=1 > .dev.vars      # print emails (invites, reset links) in the terminal instead of sending
npx wrangler d1 migrations apply planner-db --local
npm run dev              # http://127.0.0.1:8787
```

## Deploy (free tiers)

```bash
npx wrangler login
npx wrangler d1 create planner-db             # put the id in wrangler.toml
npx wrangler d1 migrations apply planner-db --remote
node -e "const k=require('crypto').createECDH('prime256v1');k.generateKeys();console.log(k.getPublicKey('base64url'),k.getPrivateKey('base64url'))"   # put the first in wrangler.toml
npx wrangler secret put VAPID_PRIVATE_KEY     # the second
npx wrangler secret put BREVO_API_KEY
npx wrangler secret put SENDER_EMAIL          # a sender verified in Brevo
npx wrangler deploy
```

Not medical advice: the planner only reminds people about what the family types in.
