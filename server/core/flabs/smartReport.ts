// Smart report: turns a received Flabs result into a Healjour-branded, patient-friendly report.
// Reference range for each parameter, in order of priority:
//   1. the range printed on the lab's report PDF (read by reportRanges.ts)
//   2. the range the admin set in the Results tool (fallback)
// No range from either source = the value is shown without a flag (we never guess medical limits).
// Plain-language notes come from paramKnowledge.ts; the optional summary and advice come from Claude
// (reportInsights.ts) and are saved per bill, only when staff ask for them.

import { createHash } from "node:crypto";
import type { FlabsResultRecord } from "./webhooks.js";
import { paramInfo, testInfo, SYSTEM_ICON, SYSTEM_LABEL } from "./paramKnowledge.js";
import type { ReportInsights } from "./reportInsights.js";

export type ParameterRange = { name: string; unit?: string; low?: number; high?: number };

export type ReportParam = {
  name: string; value: string; unit: string; range: string;
  low?: number; high?: number; num: number | null;
  flag: "NORMAL" | "LOW" | "HIGH" | "—";
  labFlag: "L" | "H" | "";          // the flag printed by the lab, if any
  source: "report" | "admin" | "none";
  mismatch: boolean;                // our flag disagrees with the lab's flag
  about?: string;                   // what it measures
  reasons?: string; impact?: string; // only when flagged LOW or HIGH
  system: string;
};
export type ReportTest = { testName: string; status: string; about?: string; system: string; normal: number; abnormal: number; parameters: ReportParam[] };
export type SmartReport = {
  reportId: string;
  verifyCode: string;
  generatedAt: string;
  patient: { name: string; contact: string };
  bill: { billId: string; bookingId: string; leadId?: string; account: string; receivedAt: string };
  reportUrl?: string;
  rangeNote?: string;               // why ranges are missing, if they are
  tests: ReportTest[];
  summary: { parameters: number; normal: number; low: number; high: number; unflagged: number; mismatches: number };
  /** Share of flagged values that are in range (null when nothing could be flagged). */
  score: number | null;
  attention: Array<ReportParam & { testName: string }>;
  systems: Array<{ system: string; label: string; icon: string; normal: number; abnormal: number }>;
  insights?: ReportInsights | null;
};

const norm = (s: string) => s.trim().toLowerCase();
const toNumber = (v: string) => {
  const n = Number(String(v).replace(/,/g, "").match(/-?\d+(\.\d+)?/)?.[0]);
  return Number.isFinite(n) ? n : null;
};

/** Healjour report ID and short verification code, stable for the same bill. */
function identity(billId: string) {
  const hex = createHash("sha256").update(`healjour:${billId}`).digest("hex").toUpperCase();
  return { reportId: `HJR-${hex.slice(0, 10)}`, verifyCode: hex.slice(10, 18) };
}

/** Changes when any value changes, so saved AI insights can be told apart from stale ones. */
export function valuesFingerprint(rec: FlabsResultRecord) {
  const flat = (rec.tests ?? []).flatMap(t => t.parameters.map(p => `${t.testName}|${p.name}|${p.value}`)).sort().join("\n");
  return createHash("sha256").update(flat).digest("hex").slice(0, 16);
}

type Band = { low?: number; high?: number; unit: string; source: "report" | "admin" };

export function buildSmartReport(rec: FlabsResultRecord, adminRanges: ParameterRange[], insights?: ReportInsights | null): SmartReport {
  const fromReport = new Map((rec.refRanges ?? []).map(r => [norm(r.name), r]));
  const fromAdmin = new Map(adminRanges.map(r => [norm(r.name), r]));
  const summary = { parameters: 0, normal: 0, low: 0, high: 0, unflagged: 0, mismatches: 0 };

  const bandFor = (name: string): Band | null => {
    const pdf = fromReport.get(norm(name));
    if (pdf) return { low: pdf.low, high: pdf.high, unit: pdf.unit, source: "report" };
    const adm = fromAdmin.get(norm(name));
    if (adm && (adm.low !== undefined || adm.high !== undefined)) return { low: adm.low, high: adm.high, unit: adm.unit ?? "", source: "admin" };
    return null;
  };

  const tests: ReportTest[] = (rec.tests ?? []).map(t => {
    const tInfo = testInfo(t.testName);
    const parameters = t.parameters.map((p): ReportParam => {
      const band = bandFor(p.name);
      const n = toNumber(p.value);
      const pdf = fromReport.get(norm(p.name));
      const labFlag: "L" | "H" | "" = pdf?.labFlag ?? "";
      let flag: ReportParam["flag"] = "—";
      if (band && n !== null) {
        if (band.low !== undefined && n < band.low) flag = "LOW";
        else if (band.high !== undefined && n > band.high) flag = "HIGH";
        else flag = "NORMAL";
      }
      const mismatch = Boolean(labFlag) && flag !== "—" && ((labFlag === "L" && flag !== "LOW") || (labFlag === "H" && flag !== "HIGH"));
      summary.parameters++;
      if (flag === "NORMAL") summary.normal++;
      else if (flag === "LOW") summary.low++;
      else if (flag === "HIGH") summary.high++;
      else summary.unflagged++;
      if (mismatch) summary.mismatches++;
      const rangeText = band && (band.low !== undefined || band.high !== undefined)
        ? band.low !== undefined && band.high !== undefined ? `${band.low} – ${band.high}`
          : band.low !== undefined ? `≥ ${band.low}` : `≤ ${band.high}`
        : "";
      const info = paramInfo(p.name);
      const side = flag === "LOW" ? info?.low : flag === "HIGH" ? info?.high : undefined;
      return {
        name: p.name, value: p.value, unit: band?.unit || "", range: rangeText, low: band?.low, high: band?.high, num: n, flag,
        labFlag, source: band?.source ?? "none", mismatch,
        about: info?.about, reasons: side?.reasons, impact: side?.impact,
        system: info?.system ?? tInfo?.system ?? "other"
      };
    });
    return {
      testName: t.testName, status: t.status, about: tInfo?.about,
      system: tInfo?.system ?? parameters.find(p => p.system !== "other")?.system ?? "other",
      normal: parameters.filter(p => p.flag === "NORMAL").length,
      abnormal: parameters.filter(p => p.flag === "LOW" || p.flag === "HIGH").length,
      parameters
    };
  });

  const flagged = summary.normal + summary.low + summary.high;
  const attention = tests.flatMap(t => t.parameters.filter(p => p.flag === "LOW" || p.flag === "HIGH").map(p => ({ ...p, testName: t.testName })));
  const bySystem = new Map<string, { normal: number; abnormal: number }>();
  for (const t of tests) for (const p of t.parameters) {
    if (p.flag === "—") continue;
    const s = bySystem.get(p.system) ?? { normal: 0, abnormal: 0 };
    if (p.flag === "NORMAL") s.normal++; else s.abnormal++;
    bySystem.set(p.system, s);
  }

  const id = identity(rec.id);
  const rangeNote = !rec.refRanges?.length && rec.refError ? rec.refError : undefined;
  return {
    ...id,
    generatedAt: new Date().toISOString(),
    patient: { name: rec.patientName || "—", contact: rec.contact || "" },
    bill: { billId: rec.id, bookingId: rec.integratorID, leadId: rec.leadId, account: rec.account, receivedAt: rec.receivedAt },
    reportUrl: rec.reportUrl,
    rangeNote,
    tests,
    summary,
    score: flagged ? Math.round((summary.normal / flagged) * 1000) / 10 : null,
    attention,
    systems: [...bySystem.entries()].map(([system, c]) => ({ system, label: SYSTEM_LABEL[system] ?? system, icon: SYSTEM_ICON[system] ?? "📋", ...c }))
      .sort((a, b) => b.abnormal - a.abnormal || a.label.localeCompare(b.label)),
    insights: insights ?? null
  };
}

// ---------------------------------------------------------------- HTML

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const FLAG_TEXT: Record<ReportParam["flag"], string> = { NORMAL: "Normal", LOW: "Low", HIGH: "High", "—": "No range" };

/** Low | Normal | High bar with the value marked, like a gauge. Only drawn when the range has both ends or one end. */
function rangeBar(p: ReportParam) {
  if (p.num === null || (p.low === undefined && p.high === undefined)) return "";
  const lo = p.low, hi = p.high;
  // Domain: the normal band in the middle third; one-sided ranges get a sensible span.
  let min: number, max: number;
  if (lo !== undefined && hi !== undefined) { const w = Math.max(hi - lo, Math.abs(hi) * 0.05 || 1); min = lo - w * 0.5; max = hi + w * 0.5; }
  else if (hi !== undefined) { min = 0; max = hi * 1.5 || 1; }
  else { min = lo! * 0.5; max = lo! * 1.5 || 1; }
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const a = lo !== undefined ? pct(lo) : 0, b = hi !== undefined ? pct(hi) : 100;
  const m = pct(p.num);
  const cls = p.flag === "NORMAL" ? "ok" : p.flag === "—" ? "na" : "bad";
  return `<div class="bar" aria-hidden="true">
    <div class="track"><span class="seg low" style="width:${a}%"></span><span class="seg mid" style="left:${a}%;width:${b - a}%"></span><span class="seg high" style="left:${b}%;width:${100 - b}%"></span></div>
    <span class="pin ${cls}" style="left:${m}%"><b>${esc(p.value)}</b></span>
    <div class="ticks">${lo !== undefined ? `<span style="left:${a}%">${esc(String(lo))}</span>` : ""}${hi !== undefined ? `<span style="left:${b}%">${esc(String(hi))}</span>` : ""}</div>
    <div class="zones"><span>Low</span><span>Normal</span><span>High</span></div>
  </div>`;
}

function scoreRing(score: number | null) {
  if (score === null) return `<div class="ring na"><b>—</b><small>no ranges</small></div>`;
  const r = 44, c = 2 * Math.PI * r, off = c * (1 - score / 100);
  const color = score >= 85 ? "#16a34a" : score >= 65 ? "#d97706" : "#dc2626";
  return `<svg class="ring" viewBox="0 0 110 110" role="img" aria-label="Health score ${score}%">
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="10"/>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 55 55)"/>
    <text x="55" y="58" text-anchor="middle" font-size="22" font-weight="800" fill="#0f172a">${score}%</text>
    <text x="55" y="76" text-anchor="middle" font-size="9.5" fill="#64748b">in range</text>
  </svg>`;
}

function insightsHtml(r: SmartReport, opts: { canGenerate: boolean; aiEnabled: boolean; stale: boolean }) {
  const i = r.insights;
  const action = (label: string) => opts.canGenerate && opts.aiEnabled
    ? `<button type="button" class="gen no-print" id="gen-ai" data-bill="${esc(r.bill.billId)}">${label}</button><span class="gen-msg no-print" id="gen-msg"></span>` : "";
  if (!i) {
    if (!opts.canGenerate) return "";
    return `<section class="card ai-empty no-print"><h2>Summary and health advice</h2>
      <p>${opts.aiEnabled
        ? "Write a plain-language summary of these results, with diet, lifestyle and follow-up test suggestions. It is written by Claude from the values and ranges above (no name or phone number is sent), and saved with this report."
        : "Add a Claude API key on the server (ANTHROPIC_API_KEY) to write a plain-language summary with diet, lifestyle and follow-up suggestions."}</p>
      ${action("Write summary and advice")}</section>`;
  }
  const list = (items: string[]) => items.length ? `<ul>${items.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  return `<section class="card ai">
    <h2>Report summary</h2><p class="sub">Simplified highlights to understand your health better.${opts.stale ? ` <span class="stale">Values changed since this summary was written.</span>` : ""}</p>
    ${i.attention.length ? `<h3 class="attn">What needs attention</h3>${i.attention.map(x => `<div class="note bad"><b>${esc(x.title)}</b><p>${esc(x.text)}</p></div>`).join("")}` : ""}
    ${i.good.length ? `<h3 class="good">What looks good</h3>${i.good.map(x => `<div class="note ok"><b>${esc(x.title)}</b><p>${esc(x.text)}</p></div>`).join("")}` : ""}
  </section>
  <section class="card ai">
    <h2>Health advisory</h2><p class="sub">Diet and lifestyle suggestions based on these results. Follow your doctor's advice first.</p>
    <div class="adv">
      ${i.diet.map(d => `<div class="adv-box"><h4>🥗 ${esc(d.title)}</h4>${list(d.items)}</div>`).join("")}
      ${i.lifestyle.length ? `<div class="adv-box"><h4>🏃 Lifestyle</h4>${list(i.lifestyle)}</div>` : ""}
      ${i.avoid.length ? `<div class="adv-box"><h4>🚫 Limit or avoid</h4>${list(i.avoid)}</div>` : ""}
    </div>
    ${i.followUp.length ? `<h3>Suggested follow-up tests</h3><table class="fu"><thead><tr><th>Test</th><th>Why</th><th>When</th></tr></thead><tbody>${i.followUp.map(f => `<tr><td><b>${esc(f.test)}</b></td><td>${esc(f.why)}</td><td>${esc(f.when)}</td></tr>`).join("")}</tbody></table>` : ""}
    <p class="fine">Written by Claude (${esc(i.model)}) on ${esc(when(i.generatedAt))} from the values and ranges in this report. ${action("Write again")}</p>
  </section>`;
}

/** Printable HTML report. Use the browser's "Save as PDF" to keep a copy. */
export function renderSmartReportHtml(r: SmartReport, labName = "Healjour Integration Studio",
  opts: { canGenerate?: boolean; aiEnabled?: boolean; stale?: boolean } = {}): string {
  const s = r.summary;
  const flaggedCount = s.normal + s.low + s.high;
  const scoreText = r.score === null
    ? "No reference ranges were found for these values, so they are shown without Low / High flags."
    : `${s.normal} of ${flaggedCount} values with a reference range are in the normal range.${s.low + s.high ? ` ${s.low + s.high} need${s.low + s.high === 1 ? "s" : ""} attention.` : " Keep up the healthy habits."}`;

  const systems = r.systems.length ? `<div class="systems">${r.systems.map(x => `<div class="sys">
      <span class="ico">${x.icon}</span><div><b>${esc(x.label)}</b><span class="pills"><i class="ok">${x.normal} normal</i>${x.abnormal ? `<i class="bad">${x.abnormal} abnormal</i>` : ""}</span></div></div>`).join("")}</div>` : "";

  const testsOverview = r.tests.length ? `<div class="tov">${r.tests.map(t => `<a class="tov-item" href="#t-${esc(slug(t.testName))}">
      <span class="ico">${SYSTEM_ICON[t.system] ?? "📋"}</span><span><b>${esc(t.testName)}</b><span class="pills">${t.normal ? `<i class="ok">${t.normal} normal</i>` : ""}${t.abnormal ? `<i class="bad">${t.abnormal} abnormal</i>` : ""}${t.normal + t.abnormal < t.parameters.length ? `<i class="na">${t.parameters.length - t.normal - t.abnormal} no range</i>` : ""}</span></span></a>`).join("")}</div>` : "";

  const attention = r.attention.length ? `<section class="card"><h2>Needs attention</h2><p class="sub">Values outside their reference range.</p>
    <table class="attn-t"><thead><tr><th>Parameter</th><th>Test</th><th>Result</th><th>Reference</th><th></th></tr></thead><tbody>
    ${r.attention.map(p => `<tr><td><a href="#p-${esc(slug(p.testName + p.name))}">${esc(p.name)}</a></td><td>${esc(p.testName)}</td><td><b>${esc(p.value)}</b> ${esc(p.unit)}</td><td>${esc(p.range)} ${esc(p.unit)}</td><td><span class="flag ${p.flag.toLowerCase()}">${p.flag === "HIGH" ? "▲ High" : "▼ Low"}</span></td></tr>`).join("")}
    </tbody></table></section>` : "";

  const tests = r.tests.map(t => `
    <section class="card test" id="t-${esc(slug(t.testName))}">
      <div class="test-head"><span class="ico">${SYSTEM_ICON[t.system] ?? "📋"}</span><div><h2>${esc(t.testName)}</h2>${t.about ? `<p class="sub">${esc(t.about)}</p>` : ""}</div><span class="st">${esc(t.status || "")}</span></div>
      <div class="legend"><i class="ok">Normal</i><i class="bad">Abnormal</i><i class="na">No range</i></div>
      ${t.parameters.length ? t.parameters.map(p => `
        <div class="param ${p.flag === "NORMAL" ? "ok" : p.flag === "—" ? "na" : "bad"}" id="p-${esc(slug(t.testName + p.name))}">
          <div class="p-head"><span class="dot"></span><b>${esc(p.name)}</b> <span class="p-val">— ${esc(p.value)} ${esc(p.unit)}</span>
            <span class="flag ${p.flag === "—" ? "na" : p.flag.toLowerCase()}">${FLAG_TEXT[p.flag]}</span>
            ${p.labFlag ? `<span class="labflag">Lab flag ${p.labFlag}${p.mismatch ? " · differs" : ""}</span>` : ""}</div>
          ${p.about ? `<p class="about">${esc(p.about)}</p>` : ""}
          ${rangeBar(p)}
          ${p.range ? "" : `<p class="about muted">No reference range for this value${p.num === null ? " (not a number)" : ""}.</p>`}
          ${p.reasons || p.impact ? `<div class="why">${p.reasons ? `<h4>Common reasons</h4><p>${esc(p.reasons)}</p>` : ""}${p.impact ? `<h4>Impact on body</h4><p>${esc(p.impact)}</p>` : ""}</div>` : ""}
        </div>`).join("") : `<p class="muted">No parameter values reported for this test.</p>`}
    </section>`).join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.patient.name)} · ${esc(r.reportId)} · Smart report</title>
<style>
  *{box-sizing:border-box}
  body{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;margin:0;background:#eef2f7;line-height:1.45}
  .page{max-width:940px;margin:24px auto;padding:0 16px}
  .card{background:#fff;border-radius:16px;box-shadow:0 6px 24px #0f172a0f;padding:24px 28px;margin:0 0 18px;break-inside:avoid-page}
  .test{break-inside:auto}
  h1{font-size:28px;margin:0 0 4px;letter-spacing:-.02em}h2{font-size:20px;margin:0}h3{font-size:15px;margin:18px 0 8px}h4{font-size:13px;margin:10px 0 4px}
  .sub{color:#64748b;font-size:13.5px;margin:4px 0 0}.muted{color:#64748b}.fine{font-size:11.5px;color:#64748b;margin-top:14px}
  header.card{display:grid;gap:18px}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:3px solid #2d5cf2;padding-bottom:14px}
  .brand b{font-size:22px;color:#2d5cf2;letter-spacing:-.02em}.brand small{display:block;color:#64748b;font-size:12px}
  .rid{text-align:right;font-size:12px;color:#334155}.rid code{font-size:13px;font-weight:700}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px 18px}
  .grid small{display:block;color:#64748b;font-size:11px;text-transform:uppercase;letter-spacing:.04em}.grid b{font-size:14px;word-break:break-all}
  .hero{display:grid;grid-template-columns:150px 1fr;gap:22px;align-items:center}
  .ring{width:140px;height:140px}.ring.na{display:grid;place-items:center;border:10px solid #e2e8f0;border-radius:50%;width:120px;height:120px}
  .counts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .counts span{padding:5px 11px;border-radius:999px;font-size:12.5px;font-weight:600;background:#f1f5f9}
  .counts .ok{background:#dcfce7;color:#166534}.counts .low{background:#dbeafe;color:#1e40af}.counts .high{background:#fee2e2;color:#991b1b}.counts .warn{background:#fef3c7;color:#92400e}
  .systems,.tov{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;margin-top:14px}
  .sys,.tov-item{display:flex;gap:10px;align-items:center;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;text-decoration:none;color:inherit}
  .tov-item:hover{border-color:#2d5cf2}
  .ico{font-size:22px;width:38px;height:38px;display:grid;place-items:center;background:#f1f5f9;border-radius:10px;flex:none}
  .pills{display:flex;gap:5px;flex-wrap:wrap;margin-top:3px}.pills i,.legend i{font-style:normal;font-size:11px;font-weight:600;padding:2px 7px;border-radius:6px}
  .ok{--c:#16a34a}.bad{--c:#dc2626}.na{--c:#94a3b8}
  i.ok{background:#dcfce7;color:#166534}i.bad{background:#fee2e2;color:#991b1b}i.na{background:#f1f5f9;color:#475569}
  .attn-t,.fu{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px}
  .attn-t th,.fu th{text-align:left;color:#64748b;font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:8px;border-bottom:1px solid #e2e8f0}
  .attn-t td,.fu td{padding:8px;border-bottom:1px solid #f1f5f9;vertical-align:top}.attn-t a{color:#1d4ed8;text-decoration:none}
  .flag{font-size:11px;font-weight:700;padding:3px 8px;border-radius:6px;white-space:nowrap}
  .flag.normal{background:#dcfce7;color:#166534}.flag.low{background:#dbeafe;color:#1e40af}.flag.high{background:#fee2e2;color:#991b1b}.flag.na{background:#f1f5f9;color:#475569}
  .test-head{display:flex;gap:12px;align-items:flex-start}.test-head>div{flex:1}.st{font-size:11.5px;color:#64748b;font-weight:600}
  .legend{display:flex;gap:6px;margin:12px 0 4px}
  .param{border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-top:10px;break-inside:avoid}
  .param.bad{border-color:#fecaca;background:#fffafa}
  .p-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.p-head .flag{margin-left:auto}
  .dot{width:9px;height:9px;border-radius:50%;background:var(--c)}.p-val{color:var(--c);font-weight:700}
  .labflag{font-size:11px;color:#b45309;font-weight:600}
  .about{font-size:13px;color:#475569;margin:6px 0 0}
  .bar{position:relative;margin:30px 4px 4px;height:50px}
  .track{position:relative;height:6px;border-radius:999px;background:#e2e8f0}
  .seg{position:absolute;top:0;height:6px}.seg.low{left:0;background:#ef4444;border-radius:999px 0 0 999px}.seg.mid{background:#22c55e}.seg.high{background:#ef4444;border-radius:0 999px 999px 0}
  .pin{position:absolute;top:-24px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center}
  .pin b{font-size:11.5px;color:#fff;background:var(--c);border-radius:6px;padding:2px 7px;white-space:nowrap}
  .pin::after{content:"";width:12px;height:12px;border-radius:50%;background:#fff;border:3px solid var(--c);margin-top:5px}
  .ticks{position:relative;height:14px;margin-top:14px}.ticks span{position:absolute;transform:translateX(-50%);font-size:11px;color:#475569}
  .zones{display:flex;justify-content:space-between;font-size:10.5px;color:#94a3b8;margin-top:0}
  .why{background:#f8fafc;border-radius:10px;padding:4px 14px 10px;margin-top:12px}.why p{font-size:13px;margin:0;color:#334155}
  .note{border-left:4px solid var(--c);background:#f8fafc;border-radius:8px;padding:10px 14px;margin:8px 0}.note p{margin:4px 0 0;font-size:13.5px;color:#334155}
  h3.attn{color:#b91c1c}h3.good{color:#15803d}
  .adv{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-top:12px}
  .adv-box{border:1px solid #e2e8f0;border-radius:12px;padding:6px 14px 10px}.adv-box ul{margin:4px 0 0;padding-left:18px;font-size:13px}.adv-box li{margin:3px 0}
  .stale{color:#b45309;font-weight:600}
  .gen{background:#2d5cf2;color:#fff;border:0;border-radius:10px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer;margin-top:10px}
  .gen:disabled{opacity:.6;cursor:wait}.gen-msg{margin-left:10px;font-size:12.5px;color:#64748b}
  .notice{font-size:12.5px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-top:12px}
  .howto ol{margin:8px 0 0;padding-left:20px;font-size:13px;color:#334155}.howto li{margin:4px 0}
  footer{font-size:11.5px;color:#64748b;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 4px 24px}
  .toolbar{display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px}
  .toolbar button,.toolbar a{background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:7px 14px;font:inherit;font-size:13px;cursor:pointer;color:#0f172a;text-decoration:none}
  @media (max-width:700px){.grid{grid-template-columns:1fr 1fr}.hero{grid-template-columns:1fr;justify-items:center;text-align:center}.card{padding:18px}}
  @media print{body{background:#fff}.page{margin:0;max-width:none;padding:0}.card{box-shadow:none;border:1px solid #e2e8f0}.no-print,.toolbar{display:none!important}.test{break-before:page}}
</style></head><body><div class="page">
<div class="toolbar no-print">${r.reportUrl ? `<a href="${esc(r.reportUrl)}" target="_blank" rel="noopener noreferrer">Original lab report</a>` : ""}<button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<header class="card">
  <div class="top">
    <div class="brand"><b>Healjour</b><small>${esc(labName)} · Smart health report</small></div>
    <div class="rid">Report ID<br><code>${esc(r.reportId)}</code><br><small>Verify code ${esc(r.verifyCode)}</small></div>
  </div>
  <div class="grid">
    <div><small>Patient</small><b>${esc(r.patient.name)}</b></div>
    <div><small>Mobile</small><b>${esc(r.patient.contact || "—")}</b></div>
    <div><small>Report date</small><b>${esc(when(r.bill.receivedAt))}</b></div>
    <div><small>Account</small><b>${esc(r.bill.account)}</b></div>
    <div><small>Bill ID (Flabs)</small><b>${esc(r.bill.billId)}</b></div>
    <div><small>Booking ID</small><b>${esc(r.bill.bookingId)}</b></div>
    <div><small>Tests</small><b>${r.tests.length}</b></div>
    <div><small>Values</small><b>${s.parameters}</b></div>
  </div>
</header>

<section class="card">
  <h1>Personalised health analysis</h1><p class="sub">An overview of your results, by test and by body system.</p>
  <div class="hero" style="margin-top:16px">
    ${scoreRing(r.score)}
    <div><b>Test score</b><p class="sub" style="font-size:14px;color:#334155">${esc(scoreText)}</p>
      <div class="counts"><span class="ok">Normal ${s.normal}</span><span class="low">Low ${s.low}</span><span class="high">High ${s.high}</span><span>No range ${s.unflagged}</span>${s.mismatches ? `<span class="warn">Differs from lab flag ${s.mismatches}</span>` : ""}</div>
    </div>
  </div>
  ${r.rangeNote ? `<p class="notice">Reference ranges: ${esc(r.rangeNote)}</p>` : ""}
  ${testsOverview ? `<h3>Tests in this report</h3>${testsOverview}` : ""}
  ${systems ? `<h3>By body system</h3>${systems}` : ""}
</section>

${attention}
${insightsHtml(r, { canGenerate: Boolean(opts.canGenerate), aiEnabled: Boolean(opts.aiEnabled), stale: Boolean(opts.stale) })}

<section class="card howto"><h2>How to read this report</h2>
  <ol>
    <li>Each value is compared with its <b>reference range</b>: the range from the lab's report, or the Healjour range list when the report has none.</li>
    <li>The bar shows where your value sits: <b style="color:#16a34a">green</b> is the normal range, <b style="color:#dc2626">red</b> is below or above it.</li>
    <li><b>Low</b> or <b>High</b> does not always mean illness. Age, sex, food, medicines, time of day and how the sample was taken can all shift a value.</li>
    <li>"Lab flag · differs" means our flag and the lab's printed flag disagree, so that value should be checked against the original report.</li>
  </ol>
</section>

${tests || `<section class="card"><p class="muted">No results have been received for this bill yet.</p></section>`}

<section class="card"><h2>Disclaimer</h2>
  <p class="sub">This report explains lab results in plain language. It is for information only, supports and does not replace your doctor's judgement, and is not a diagnosis. The explanations and any advice are general; always discuss your results and any change in diet, exercise or medicines with a qualified doctor. In an emergency, seek medical care at once.</p>
</section>
<footer><span>Generated by Healjour · ${esc(when(r.generatedAt))}</span><span>Report ${esc(r.reportId)} · verify ${esc(r.verifyCode)}</span></footer>
</div>
${opts.canGenerate && opts.aiEnabled ? `<script>
(function(){var b=document.getElementById("gen-ai");if(!b)return;var m=document.getElementById("gen-msg");
b.addEventListener("click",function(){b.disabled=true;m.textContent="Writing… this can take up to a minute.";
fetch("/api/flabs/results/"+encodeURIComponent(b.dataset.bill)+"/insights",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
.then(function(r){return r.json().then(function(d){if(!r.ok||!d.ok)throw new Error(d.error||"Could not write the summary.");location.reload();});})
.catch(function(e){b.disabled=false;m.textContent=e.message;});});})();
</script>` : ""}
</body></html>`;
}

function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60); }
