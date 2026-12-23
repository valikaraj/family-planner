# Family Planner – daily support for parents who live far away

A small web app for adult children who look after parents in another city or country.

**[Try the live demo](https://parent-planner.parent-planner.workers.dev/demo)**: a sample family, nothing is saved on the server and no emails are sent.

![Family Planner: one person's day with the parents' local times next to each task](docs/screenshot.png)

- **Type it the way you'd say it:** "Mom's BP tablet every day 8am her time, call Mom Wed and Sun 7pm my time". Claude turns it into tasks in the right time zones, and you check them before saving.
- **Every person sees their own day** in their own time zone, with the other person's time next to each item ("8:30 PM · 8:00 AM for Mom").
- **Email reminders** go to whoever needs them, at the right moment or ahead of time (10 min, 1 hour, 1 day).
- **A morning plan email** for each person, with a short note written by Claude.
- A check list for each day, so you can see what's done.

## How it works

| Part | What it does |
|---|---|
| Cloudflare Worker (`src/index.ts`) | Serves the page and a small JSON API, and runs every minute (cron) to send what's due |
| Workers KV | Stores people, tasks and check marks, plus a "sent" log so nothing goes out twice |
| `src/schedule.ts` | Time-zone math (DST safe) for occurrences, reminders and agendas, with unit tests |
| `src/ai.ts` | Claude (`claude-opus-5-5`, low effort, structured JSON output) to parse tasks and write the morning note |
| `src/email.ts` | Brevo transactional email API (free tier, 300 emails/day) |
| `public/index.html` | The planner page: plain HTML/CSS/JS, mobile friendly, light and dark mode |

The planner is protected by a passcode; the browser keeps an HttpOnly cookie for 90 days.

## Run it

```bash
npm install
npm test                 # time-zone and reminder tests
echo APP_PASSCODE=pick-one > .dev.vars
npm run dev              # http://127.0.0.1:8787
```

## Deploy (free tiers)

```bash
npx wrangler login
npx wrangler kv namespace create PLANNER      # put the id in wrangler.toml
npx wrangler secret put APP_PASSCODE
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put BREVO_API_KEY
npx wrangler secret put SENDER_EMAIL          # a sender verified in Brevo
npx wrangler deploy
```

Not medical advice: the planner only reminds people about what the family types in.
