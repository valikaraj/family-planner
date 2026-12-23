// Claude features: turn a plain sentence into planner tasks, and write a warm morning note.
import Anthropic from "@anthropic-ai/sdk";
import { type Person, type Task, zoned } from "./schedule.ts";

const MODEL = "claude-opus-5-5";

const TASK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tasks", "question"],
  properties: {
    question: { type: "string", description: "Empty string, or ONE short question if something essential (like the time) is missing." },
    tasks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "notes", "forPerson", "time", "repeatType", "date", "days", "remindBefore", "notify", "category"],
        properties: {
          title: { type: "string", description: "Short, friendly task title, e.g. 'Mom: BP tablet'" },
          notes: { type: "string" },
          forPerson: { type: "string", description: "id of the person whose local time `time` is in" },
          time: { type: "string", description: "HH:MM, 24-hour, in forPerson's time zone" },
          repeatType: { type: "string", enum: ["once", "daily", "weekly"] },
          date: { type: "string", description: "YYYY-MM-DD in forPerson's time zone when repeatType is once, else empty" },
          days: { type: "array", items: { type: "integer", enum: [0, 1, 2, 3, 4, 5, 6] }, description: "0=Sunday..6=Saturday when weekly, else []" },
          remindBefore: { type: "integer", enum: [0, 5, 10, 15, 30, 60, 120, 1440] },
          notify: { type: "array", items: { type: "string" }, description: "person ids who should get the reminder email" },
          category: { type: "string", enum: ["medicine", "doctor", "call", "bills", "errand", "health", "other"] },
        },
      },
    },
  },
} as const;

export interface ParsedTask extends Omit<Task, "id" | "active" | "repeat"> {
  repeatType: "once" | "daily" | "weekly"; date: string; days: number[];
}

async function ask(apiKey: string, system: string, user: string, schema?: object) {
  const client = new Anthropic({ apiKey });
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",                    // if the model declines, the API retries on a suitable fallback model
    output_config: { effort: "low", ...(schema ? { format: { type: "json_schema", schema } } : {}) },
    system,
    messages: [{ role: "user", content: user }],
  } as any);
  if (res.stop_reason === "refusal") throw new Error("The AI declined this request.");
  if (res.stop_reason === "max_tokens") throw new Error("The AI reply was cut off. Try a shorter sentence.");
  const text = res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return text;
}

export async function parseTasks(apiKey: string, text: string, people: Person[], now: Date) {
  const who = people.map(p => {
    const z = zoned(now, p.tz);
    return `- id "${p.id}": ${p.name} (${p.relation}), time zone ${p.tz}, local now ${z.ymd} ${String(z.h).padStart(2, "0")}:${String(z.mi).padStart(2, "0")}, weekday ${z.weekday}`;
  }).join("\n");
  const me = people.find(p => p.relation === "me");
  const system = `You turn a family caregiver's note into tasks for a daily planner that helps them support parents who live far away.
People:
${who}

Rules:
- "time" is always in the time zone of "forPerson". Tasks the parent does (medicine, walks, doctor visits) belong to the parent. Calls belong to whoever the sentence's time refers to; if it says "her time"/"his time" use the parent, if it says "my time" or nothing, use ${me ? `"${me.id}"` : "the caregiver"}.
- "notify": the parent for things they do themselves, and ${me ? `"${me.id}"` : "the caregiver"} unless they clearly do not want it. For calls, notify the caregiver.
- Relative dates ("tomorrow", "Friday") are relative to forPerson's local date above.
- remindBefore: 0 for medicine, 60 for appointments, 10 for calls, 1440 for bills, otherwise 15, unless the note says otherwise.
- Only use person ids from the list. Never invent medical advice; copy dosages exactly as written.
- If the note has no time, pick a sensible one only for obvious cases (morning = 08:00, evening = 19:00); otherwise ask in "question" and return no tasks.`;
  const out = await ask(apiKey, system, text, TASK_SCHEMA);
  const parsed = JSON.parse(out) as { tasks: ParsedTask[]; question: string };
  const ids = new Set(people.map(p => p.id));
  parsed.tasks = parsed.tasks.filter(t => ids.has(t.forPerson) && /^\d{2}:\d{2}$/.test(t.time))
    .map(t => ({ ...t, notify: t.notify.filter(id => ids.has(id)) }));
  return parsed;
}

export async function morningNote(apiKey: string, person: Person, lines: string[]): Promise<string> {
  const system = `Write a 2-3 sentence warm, upbeat good-morning note for ${person.name}'s daily plan email from a family planner. ${person.relation === "parent" ? "They are an elderly parent; keep it simple and kind." : "They are the adult child supporting their parents from far away."} Mention the most important item. No medical advice. Plain text, no greeting line like 'Subject'.`;
  return (await ask(apiKey, system, lines.length ? `Today's plan:\n${lines.join("\n")}` : "Nothing is scheduled today.")).trim();
}
