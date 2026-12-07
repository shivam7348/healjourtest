import { useEffect, useState } from "react";
import { Building2, CheckCircle2, Plus, Search, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type PortalLab, type PortalUser } from "./api";
import { CasesBoard } from "./CasesBoard";
import { TeamPanel } from "./TeamPanel";
import { CreatedBy, WorkspaceTag } from "../lib/record-tags";

type CatalogTest = { code: string; name: string; active: boolean };

/** Healjour admin: every lab's cases, with "send booking to lab" on top. */
export function AdminLabCases() {
  const [labs, setLabs] = useState<PortalLab[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [sending, setSending] = useState(false);
  useEffect(() => { void api<{ labs: PortalLab[] }>("/api/portal/labs").then(d => setLabs(d.labs)).catch(() => undefined); }, [reloadKey]);
  const unseen = labs.reduce((n, l) => n + (l.unseen ?? 0), 0);

  return <div className="content core-page flabs-theme">
    <div className="page-heading">
      <div><div className="eyebrow">LAB PORTAL</div><h1>Lab cases</h1><p>Bookings sent to partner labs, and everything the labs send back: status, results and reports.{unseen ? ` ${unseen} case(s) have new lab updates.` : ""}</p></div>
      <Button variant="default" onClick={() => setSending(!sending)}><Send size={15} /> {sending ? "Close" : "Send booking to lab"}</Button>
    </div>
    {sending && <SendCaseForm labs={labs.filter(l => l.active)} onSent={() => { setSending(false); setReloadKey(k => k + 1); }} />}
    <CasesBoard role="healjour_admin" labs={labs} reloadKey={reloadKey} />
  </div>;
}

function SendCaseForm({ labs, onSent }: { labs: PortalLab[]; onSent: () => void }) {
  const [tests, setTests] = useState<CatalogTest[]>([]);
  const [f, setF] = useState({ labId: labs[0]?.id ?? "", name: "", age: "", ageUnit: "year", gender: "", phone: "", priority: "routine", collection: "lab_visit", scheduledAt: "", notes: "" });
  const [codes, setCodes] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (code: string) => setCodes(prev => prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]);
  // Every word must appear in the name or code, so "glucose fast" finds "Glucose Fasting; (FBS)".
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? tests.filter(t => { const hay = `${t.name} ${t.code}`.toLowerCase(); return words.every(w => hay.includes(w)); }) : tests;
  useEffect(() => {
    void api<{ tests: CatalogTest[] }>("/api/portal/cases/test-options")
      .then(d => setTests(d.tests.filter(t => t.active)))
      .catch(e => setError(e instanceof Error ? e.message : "Could not load tests."));
  }, []);
  useEffect(() => { if (!f.labId && labs[0]) setF(prev => ({ ...prev, labId: labs[0].id })); }, [labs]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const send = async () => {
    setBusy(true); setError("");
    try {
      await api("/api/portal/cases", { body: {
        labId: f.labId,
        patient: { name: f.name, age: Number(f.age), ageUnit: f.ageUnit, gender: f.gender, phone: f.phone || undefined },
        tests: tests.filter(t => codes.includes(t.code)).map(t => ({ code: t.code, name: t.name })),
        priority: f.priority, collection: f.collection,
        scheduledAt: f.scheduledAt ? new Date(f.scheduledAt).toISOString() : undefined,
        notes: f.notes || undefined
      } });
      onSent();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send."); } finally { setBusy(false); }
  };

  if (!labs.length) return <div className="plain-hint"><Building2 size={15} /><span>Add a lab first in <b>Labs &amp; Users</b>.</span></div>;
  return <section className="access-card">
    <div className="access-card-head"><div><h2>Send booking to lab</h2><p>The lab sees it in its portal at once, as a new case.</p></div></div>
    <div className="form-grid">
      <label className="field"><span>Lab *</span><select value={f.labId} onChange={set("labId")}>{labs.map(l => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</select></label>
      <label className="field"><span>Patient name *</span><input value={f.name} onChange={set("name")} /></label>
      <label className="field"><span>Age *</span><input type="number" min="0" value={f.age} onChange={set("age")} /></label>
      <label className="field"><span>Age unit</span><select value={f.ageUnit} onChange={set("ageUnit")}><option value="year">Year</option><option value="month">Month</option><option value="day">Day</option></select></label>
      <label className="field"><span>Gender *</span><select value={f.gender} onChange={set("gender")}><option value="">Choose</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label>
      <label className="field"><span>Phone</span><input value={f.phone} onChange={set("phone")} placeholder="10 digits" /></label>
      <label className="field"><span>Priority</span><select value={f.priority} onChange={set("priority")}><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option></select></label>
      <label className="field"><span>Collection</span><select value={f.collection} onChange={set("collection")}><option value="lab_visit">Lab visit</option><option value="home">Home collection</option></select></label>
      <label className="field"><span>Scheduled</span><input type="datetime-local" value={f.scheduledAt} onChange={set("scheduledAt")} /></label>
      <label className="field full"><span>Note for the lab</span><input value={f.notes} onChange={set("notes")} /></label>
    </div>
    <div className="trace-subhead">Tests * ({codes.length} selected)</div>
    <div className="test-search-row">
      <label className="corp-search test-search"><Search size={14} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search tests by name or code" aria-label="Search tests"
          onKeyDown={e => { if (e.key === "Escape") setQ(""); }} />
        {q && <button type="button" aria-label="Clear search" onClick={() => setQ("")}><X size={13} /></button>}
      </label>
      <small>{q ? `${shown.length} of ${tests.length} tests` : `${tests.length} tests`}</small>
    </div>
    {codes.length > 0 && <div className="test-chosen">{tests.filter(t => codes.includes(t.code)).map(t => <span key={t.code}>
      {t.name} <small>{t.code}</small>
      <button type="button" aria-label={`Remove ${t.name}`} onClick={() => toggle(t.code)}><X size={12} /></button>
    </span>)}</div>}
    {shown.length === 0 ? <p className="test-empty">No test matches "{q}".</p> :
      <div className="test-pick">{shown.map(t => <label key={t.code} className={codes.includes(t.code) ? "on" : ""}>
        <input type="checkbox" checked={codes.includes(t.code)} onChange={() => toggle(t.code)} />
        {t.name} <small>{t.code}</small>
      </label>)}</div>}
    {error && <div className="access-message error"><X size={16} />{error}</div>}
    <div className="builder-actions">
      <Button variant="default" disabled={busy || !f.labId || f.name.trim().length < 2 || f.age === "" || !f.gender || !codes.length} onClick={() => void send()}><Send size={15} /> {busy ? "Sending…" : "Send to lab"}</Button>
    </div>
  </section>;
}

type LabForm = { id?: string; code: string; name: string; city: string; contactEmail: string; contact: string; address: string; lat: string; lng: string; pincodes: string };
const emptyLabForm = (): LabForm => ({ code: "", name: "", city: "", contactEmail: "", contact: "", address: "", lat: "", lng: "", pincodes: "" });
const labToForm = (l: PortalLab): LabForm => ({
  id: l.id, code: l.code, name: l.name, city: l.city ?? "", contactEmail: l.contactEmail ?? "", contact: l.contact ?? "", address: l.address ?? "",
  lat: l.location ? String(l.location.lat) : "", lng: l.location ? String(l.location.lng) : "", pincodes: (l.serviceablePincodes ?? []).join(", ")
});
const splitPincodes = (text: string) => text.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
const pincodeCount = (text: string) => new Set(splitPincodes(text)).size;
/** The request body for the lab form, or a message saying what to fix. */
function labFormBody(f: LabForm): Record<string, unknown> | string {
  const pins = splitPincodes(f.pincodes);
  const bad = pins.filter(p => !/^\d{6}$/.test(p));
  if (bad.length) return `These are not 6-digit pincodes: ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? "…" : ""}`;
  if (f.contact && !/^\d{10}$/.test(f.contact)) return "Contact number must be 10 digits.";
  let location: { lat: number; lng: number } | null = null;
  if (f.lat.trim() || f.lng.trim()) {
    const lat = Number(f.lat), lng = Number(f.lng);
    if (!f.lat.trim() || !f.lng.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return "Enter both latitude and longitude as numbers (e.g. 28.5708 and 77.3261), or leave both empty.";
    location = { lat, lng };
  }
  return { name: f.name, city: f.city, contactEmail: f.contactEmail, contact: f.contact, address: f.address, location, serviceablePincodes: [...new Set(pins)] };
}

/** Healjour admin: labs (add, edit, pause) and each lab's users; plus the Healjour admin team. */
export function AdminLabsUsers({ me }: { me: PortalUser }) {
  const [labs, setLabs] = useState<PortalLab[]>([]);
  const [selected, setSelected] = useState<string | "healjour">("healjour");
  const [form, setForm] = useState<LabForm | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = async () => {
    try { setLabs((await api<{ labs: PortalLab[] }>("/api/portal/labs")).labs); } catch (e) { setError(e instanceof Error ? e.message : "Could not load labs."); }
  };
  useEffect(() => { void load(); }, []);

  const saveLab = async () => {
    if (!form) return;
    setError(""); setNotice("");
    const body = labFormBody(form);
    if (typeof body === "string") { setError(body); return; }
    try {
      if (form.id) {
        const d = await api<{ lab: PortalLab }>(`/api/portal/labs/${form.id}`, { method: "PUT", body });
        setForm(null); setNotice(`${d.lab.name} saved.`);
        await load();
      } else {
        const d = await api<{ lab: PortalLab }>("/api/portal/labs", { body: { ...body, code: form.code } });
        setForm(null); setNotice(`${d.lab.name} added. Now add its first user (lab admin).`);
        await load(); setSelected(d.lab.id);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the lab."); }
  };
  const toggle = async (lab: PortalLab) => {
    if (lab.active && !window.confirm(`Pause ${lab.name}? All its users will be signed out and cannot sign in until you resume it.`)) return;
    try { await api(`/api/portal/labs/${lab.id}`, { method: "PUT", body: { active: !lab.active } }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not update the lab."); }
  };
  const lab = labs.find(l => l.id === selected) ?? null;

  return <div className="content core-page flabs-theme">
    <div className="page-heading">
      <div><div className="eyebrow">LAB PORTAL</div><h1>Labs &amp; users</h1><p>Each partner lab gets its own login. Lab users see only their own lab's cases.</p></div>
      {!form && <Button variant="default" onClick={() => setForm(emptyLabForm())}><Plus size={15} /> Add lab</Button>}
    </div>
    {form && <section className="access-card">
      <div className="access-card-head"><div>
        <h2>{form.id ? `Edit ${form.name || "lab"}` : "New lab"}</h2>
        <p>{form.id ? "The code cannot change." : "The code appears on cases and logs; it cannot change later."} Address, map position and pincodes are shown to API partners in GET /api/v1/branches.</p>
      </div></div>
      <div className="form-grid">
        <label className="field"><span>Code *</span><input value={form.code} disabled={!!form.id} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="LAB-NOIDA-01" /></label>
        <label className="field"><span>Name *</span><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Noida Diagnostics" /></label>
        <label className="field"><span>City</span><input value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} /></label>
        <label className="field"><span>Contact email</span><input type="email" value={form.contactEmail} onChange={e => setForm({ ...form, contactEmail: e.target.value })} /></label>
        <label className="field"><span>Contact number</span><input inputMode="numeric" maxLength={10} value={form.contact} onChange={e => setForm({ ...form, contact: e.target.value.replace(/\D/g, "") })} placeholder="10 digits" /></label>
        <label className="field"><span>Address</span><input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="C-12, Sector 18, Noida" /></label>
        <label className="field"><span>Latitude</span><input inputMode="decimal" value={form.lat} onChange={e => setForm({ ...form, lat: e.target.value })} placeholder="28.5708" /></label>
        <label className="field"><span>Longitude</span><input inputMode="decimal" value={form.lng} onChange={e => setForm({ ...form, lng: e.target.value })} placeholder="77.3261" /></label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>Serviceable pincodes (home collection){pincodeCount(form.pincodes) ? ` · ${pincodeCount(form.pincodes)}` : ""}</span>
          <textarea rows={3} value={form.pincodes} onChange={e => setForm({ ...form, pincodes: e.target.value })} placeholder="201301, 201303, 201304 (comma, space or one per line). Leave empty for lab visits only." />
        </label>
      </div>
      <div className="builder-actions"><Button variant="default" onClick={() => void saveLab()}>Save lab</Button><Button variant="outline" onClick={() => setForm(null)}>Cancel</Button></div>
    </section>}
    {error && <div className="access-message error"><X size={16} />{error}</div>}
    {notice && <div className="access-message success"><CheckCircle2 size={16} />{notice}</div>}

    <div className="labs-grid">
      <button type="button" className={`lab-tile ${selected === "healjour" ? "on" : ""}`} onClick={() => setSelected("healjour")}>
        <b>Healjour team</b><small>Admins of all labs</small>
      </button>
      {labs.map(l => <div key={l.id} className={`lab-tile ${selected === l.id ? "on" : ""} ${l.active ? "" : "paused"}`} role="button" tabIndex={0} onClick={() => setSelected(l.id)} onKeyDown={e => { if (e.key === "Enter") setSelected(l.id); }}>
        <b>{l.name}</b><small>{l.code}{l.city ? ` · ${l.city}` : ""}</small>
        <WorkspaceTag workspace={l.workspace} />
        <CreatedBy creator={l.creator} />
        <small>{l.users ?? 0} user(s) · {l.openCases ?? 0} open case(s){l.unseen ? ` · ${l.unseen} new update(s)` : ""}</small>
        {(l.address || l.serviceablePincodes?.length) ? <small>{l.address || "No address"}{l.serviceablePincodes?.length ? ` · ${l.serviceablePincodes.length} pincode(s)` : ""}</small> : null}
        <span className={`access-status ${l.active ? "active" : "revoked"}`}>{l.active ? "active" : "paused"}</span>
        <div style={{ display: "flex", gap: 6 }}>
          <Button variant="outline" size="sm" onClick={e => { e.stopPropagation(); setError(""); setNotice(""); setForm(labToForm(l)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</Button>
          <Button variant="outline" size="sm" onClick={e => { e.stopPropagation(); void toggle(l); }}>{l.active ? "Pause" : "Resume"}</Button>
        </div>
      </div>)}
    </div>
    <TeamPanel me={me} lab={lab} />
  </div>;
}
