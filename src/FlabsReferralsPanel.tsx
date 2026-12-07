import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, RefreshCw, Save, Search, Trash2, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFlabsReferrals } from "./FlabsReferralPicker";

type Row = { name: string; flabsId: string };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Referral hospitals (or doctors) of one Flabs account (GET /client/crm/hospitals or /doctors), and the
 * Healjour hospital / doctor clients mapped to them. Flabs has no API to create one: new hospitals are added
 * in the lab software, then appear here. The mapped Flabs ID is sent as referredHospitalOrganization / hospital.
 */
export default function FlabsReferralsPanel({ connectionId, kind }: { connectionId: string; kind: "hospital" | "doctor" }) {
  const referrals = useFlabsReferrals(connectionId);
  const plural = kind === "hospital" ? "hospitals" : "doctors";
  const items = (kind === "hospital" ? referrals.data?.hospitals : referrals.data?.doctors) ?? [];
  const listError = kind === "hospital" ? referrals.data?.hospitalsError : referrals.data?.doctorsError;
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadRows = async () => {
    const res = await fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/prebooking-settings`);
    if (!res.ok) return;
    const s = (await res.json()).settings;
    setRows((s[plural] ?? []).map((r: Row) => ({ name: r.name, flabsId: r.flabsId })));
  };
  useEffect(() => { void loadRows(); }, [connectionId, kind]);

  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const mappedIds = new Set(rows.map(r => r.flabsId).filter(Boolean));
  const q = query.trim().toLowerCase();
  const shown = items.filter(i => !q || i.name.toLowerCase().includes(q) || i.id.includes(q));
  const unmapped = items.filter(i => !mappedIds.has(i.id));

  const autoMatch = () => {
    const filled = rows.map(r => r.flabsId ? r : { ...r, flabsId: items.find(i => norm(i.name) === norm(r.name))?.id ?? "" });
    const added = unmapped.filter(i => !rows.some(r => norm(r.name) === norm(i.name)));
    setRows([...filled, ...added.map(i => ({ name: i.name, flabsId: i.id }))]);
    setNotice(`${added.length} ${plural} added with the same name. Rename the Healjour side if yours differs, then Save.`);
  };
  const addOne = (id: string) => {
    const it = byId.get(id);
    if (it && !mappedIds.has(id)) setRows([...rows, { name: it.name, flabsId: it.id }]);
  };

  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const clean = rows.filter(r => r.name.trim() && r.flabsId).map(r => ({ name: r.name.trim(), flabsId: r.flabsId }));
      const res = await fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/referral-mappings/${plural}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: clean })
      });
      const d = await res.json();
      if (!res.ok || d.ok === false) throw new Error(d.error || "Could not save.");
      setNotice(`${d.settings[plural].length} Healjour ${plural} saved. They show by name in the booking and pre-booking forms.`);
      await loadRows();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  };
  const update = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const Title = kind === "hospital" ? "Hospitals" : "Doctors";

  return <div className="corp-panel">
    <div className="corp-head">
      <div><b>Referral {plural} in Flabs</b><small>{referrals.data ? `${items.length} active` : "Loading…"}</small></div>
      <Button variant="outline" size="sm" disabled={referrals.loading} onClick={() => void referrals.reload()}><RefreshCw size={13} className={referrals.loading ? "spin" : ""} /> Refresh</Button>
    </div>
    {listError && <div className="access-message error"><X size={16} />{listError}</div>}
    {error && <div className="access-message error"><X size={16} />{error}</div>}
    {notice && <div className="access-message success">{notice}</div>}

    {items.length > 0 && <>
      <label className="corp-search"><Search size={14} /><input placeholder={`Search ${plural}`} value={query} onChange={e => setQuery(e.target.value)} /></label>
      <ul className="corp-list">{shown.slice(0, 100).map(i => <li key={i.id}>
        <span><b>{i.name}</b><code>{i.id}</code></span>
        {mappedIds.has(i.id)
          ? <span className="corp-pill">In Healjour</span>
          : <Button variant="outline" size="sm" onClick={() => addOne(i.id)}><Plus size={13} /> Add to Healjour</Button>}
        <button type="button" className="corp-icon" title="Copy ID" onClick={() => void navigator.clipboard?.writeText(i.id)}><Copy size={13} /></button>
      </li>)}</ul>
      {shown.length > 100 && <small className="corp-empty">Showing 100 of {shown.length}. Search to narrow down.</small>}
    </>}
    {referrals.data && !listError && items.length === 0 && <p className="corp-empty">This branch has no active referral {plural} in Flabs. Add them in the lab software first.</p>}

    <div className="corp-head corp-map-head">
      <div><b>Healjour {plural} → Flabs</b><small>Your {kind} clients in Healjour. Bookings for one go to Flabs with the mapped {kind} ID{kind === "hospital" ? " (referredHospitalOrganization)" : " (referredOrganization)"}. Save to apply.</small></div>
      <div className="corp-actions">
        <Button variant="outline" size="sm" disabled={!unmapped.length} onClick={autoMatch}><Wand2 size={13} /> Add all by name</Button>
        <Button variant="outline" size="sm" onClick={() => setRows([...rows, { name: "", flabsId: "" }])}><Plus size={13} /> Add row</Button>
      </div>
    </div>
    {rows.length === 0 ? <p className="corp-empty">No Healjour {plural} yet. Use "Add to Healjour" above, Add all by name, or Add row.</p> : <div className="corp-table-wrap"><table className="corp-table">
      <thead><tr><th>{Title.slice(0, -1)} name in Healjour</th><th>Flabs {kind}</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>
        <td><input value={r.name} onChange={e => update(i, { name: e.target.value })} placeholder={kind === "hospital" ? "e.g. City Care Hospital" : "e.g. Dr. Anil Mehta"} /></td>
        <td><select value={r.flabsId} onChange={e => update(i, { flabsId: e.target.value })}>
          <option value="">Choose…</option>
          {items.map(it => <option key={it.id} value={it.id}>{it.name}</option>)}
          {r.flabsId && !byId.has(r.flabsId) && <option value={r.flabsId}>{r.flabsId} (not active in Flabs)</option>}
        </select></td>
        <td><button type="button" className="corp-icon danger" aria-label="Remove row" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={13} /></button></td>
      </tr>)}</tbody>
    </table></div>}
    <div className="builder-actions"><Button variant="default" size="sm" disabled={busy} onClick={() => void save()}><Save size={13} /> Save {plural}</Button></div>
  </div>;
}
