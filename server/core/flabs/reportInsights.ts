// Optional plain-language summary and health advice for a smart report, written by Claude.
// Only the test values, units, ranges and flags are sent: never the patient's name, phone or IDs.
// Written once when staff ask, then saved per bill ("smartInsights") with a fingerprint of the values.

import { askJson, aiEnabled, aiError } from "../test-builder.js";
import type { SmartReport } from "./smartReport.js";

export type ReportInsights = {
  billId: string;
  fingerprint: string;
  model: string;
  generatedAt: string;
  attention: Array<{ title: string; text: string }>;
  good: Array<{ title: string; text: string }>;
  diet: Array<{ title: string; items: string[] }>;
  lifestyle: string[];
  avoid: string[];
  followUp: Array<{ test: string; why: string; when: string }>;
};

const MODEL = "claude-opus-5-5";
const items = (props: Record<string, unknown>) => ({ type: "array", items: { type: "object", properties: props, required: Object.keys(props), additionalProperties: false } });
const str = { type: "string" };
const schema = {
  type: "object",
  properties: {
    attention: items({ title: str, text: str }),
    good: items({ title: str, text: str }),
    diet: items({ title: str, items: { type: "array", items: str } }),
    lifestyle: { type: "array", items: str },
    avoid: { type: "array", items: str },
    followUp: items({ test: str, why: str, when: str })
  },
  required: ["attention", "good", "diet", "lifestyle", "avoid", "followUp"],
  additionalProperties: false
};

const SYSTEM = `You write the patient-friendly summary section of a lab test report for patients in India.
You get only test names, values, units, reference ranges and flags. Write for a non-medical reader, in clear simple English.

Rules:
- Base every statement on the values given. Do not invent values, symptoms, history, age or sex.
- Group related abnormal values into one point where they tell one story (for example low MCV + low MCH + high RDW suggest a pattern often seen with low iron). Say "may suggest" or "is often seen with", never a diagnosis.
- "attention": 0–5 points, most important first. Each has a short title and 2–4 sentences: what the pattern may mean and the next sensible step with a doctor. Values only slightly outside range should be described as mild.
- "good": 1–4 points about related groups of values that are in range, each 1–3 sentences.
- "diet": 1–4 groups (e.g. "Iron-rich foods", "Heart-healthy choices") with 3–6 practical Indian food suggestions each (vegetarian first, then non-vegetarian if relevant), tied to the results. Include a "Balanced everyday diet" group if nothing is abnormal.
- "lifestyle": 3–6 practical habits (sleep, activity, sunlight, water, stress) tied to the results.
- "avoid": 0–5 things to limit, tied to the results. Never tell the patient to stop or change a prescribed medicine; you may say "ask your doctor before taking supplements".
- "followUp": 0–4 tests a doctor might consider, each with why (tied to a value) and when (e.g. "after 3 months"). Only common, reasonable tests.
- Values without a reference range: mention them only if clearly relevant, without calling them high or low.
- No emergency language unless a value is extremely far outside its range; then advise seeing a doctor promptly.`;

export async function writeInsights(report: SmartReport, fingerprint: string): Promise<ReportInsights> {
  if (!aiEnabled()) throw new Error("Claude is not set up on this server (add ANTHROPIC_API_KEY).");
  const lines = report.tests.flatMap(t => [
    `## ${t.testName}`,
    ...t.parameters.map(p => `- ${p.name}: ${p.value}${p.unit ? ` ${p.unit}` : ""} | range: ${p.range || "none"} | flag: ${p.flag === "—" ? "no range" : p.flag}`)
  ]);
  if (!lines.length) throw new Error("This report has no values yet.");
  try {
    const out = await askJson<Omit<ReportInsights, "billId" | "fingerprint" | "model" | "generatedAt">>(
      SYSTEM, `Lab results:\n${lines.join("\n")}`, schema
    );
    return { ...out, billId: report.bill.billId, fingerprint, model: MODEL, generatedAt: new Date().toISOString() };
  } catch (error) {
    throw new Error(aiError(error));
  }
}
