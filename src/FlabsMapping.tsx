import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, RefreshCw, Save, Trash2, X } from "lucide-react";

type FlabsTest = { _id: string; name: string; code: string; cost: number };
type Suggestion = FlabsTest;
type HealjourTest = {
  code: string; name: string; loinc: string | null; price: number;
  mapping: { flabsId: string; flabsCode: string; flabsName: string; flabsCost: number; source: "auto" | "manual" } | null;
  suggestions: Suggestion[];
};
type HealjourPackage = {
  code: string; name: string; price: number; testCodes: string[]; includedTests: Array<{ code: string; name: string }>;
  mapping: { flabsId: string; flabsCode: string; flabsName: string; flabsCost: number; source: "auto" | "manual" } | null;
  suggestions: Suggestion[];
};
type FlabsPackage = { _id: string; name: string; code: string; cost: number };
type View = {
  branchId: string; party: { field: string; id: string } | null;
  healjourTests: HealjourTest[]; flabsTests: FlabsTest[];
  healjourPackages: HealjourPackage[]; flabsPackages: FlabsPackage[];
};
type Kind = "test" | "package";

/**
 * Maps each Healjour test to one Flabs test of the chosen account.
 * Suggestions come from matching names; staff can always pick any Flabs test from the full list.
 */
export default function FlabsMapping({ connectionId, label, onChanged, onClose, initialTab = "test" }: {
  connectionId: string; label: string; onChanged: () => void; onClose: () => void; initialTab?: Kind;
}) {
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<Kind>(initialTab);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Corporate whose tests and packages (with their prices) are shown. "" = the account's own list.
  const [corporates, setCorporates] = useState<Array<{ id: string; name: string }>>([]);
  const [corporateId, setCorporateId] = useState("");

  const load = async (corporate = corporateId) => {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/flabs/connections/${connectionId}/mapping-view${corporate ? `?corporateUser=${encodeURIComponent(corporate)}` : ""}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load Flabs tests.");
      setView(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Flabs tests.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void fetch(`/api/flabs/connections/${connectionId}/corporates`).then(r => r.json()).then(d => setCorporates(d.corporates ?? [])).catch(() => setCorporates([]));
  }, [connectionId]);
  const chooseCorporate = (id: string) => { setCorporateId(id); setPicked({}); void load(id); };
  useEffect(() => { void load(); }, [connectionId]);

  const mappedCount = view?.healjourTests.filter(t => t.mapping).length ?? 0;
  const mappedPackageCount = view?.healjourPackages.filter(p => p.mapping).length ?? 0;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (view?.healjourTests ?? []).filter(t => !q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q));
  }, [view, search]);
  const visiblePackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (view?.healjourPackages ?? []).filter(p => !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
      || p.includedTests.some(t => t.name.toLowerCase().includes(q)));
  }, [view, search]);

  const save = async (kind: Kind, code: string, flabsId: string) => {
    if (!flabsId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/flabs/connections/${connectionId}/mappings/${kind}/${encodeURIComponent(code)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ flabsId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save mapping.");
      setNotice(data.message);
      setPicked(p => { const next = { ...p }; delete next[`${kind}:${code}`]; return next; });
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save mapping.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (kind: Kind, code: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/flabs/connections/${connectionId}/mappings/${kind}/${encodeURIComponent(code)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not remove mapping.");
      setNotice(data.message);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove mapping.");
    } finally {
      setBusy(false);
    }
  };

  const autoMatch = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/flabs/connections/${connectionId}/sync`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Auto-match failed.");
      setNotice(`Auto-match: ${data.matched.length} test(s) matched by code. Your manual choices are kept.`);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Auto-match failed.");
    } finally {
      setBusy(false);
    }
  };

  return <section className="flabs-mapping">
    <div className="access-card-head">
      <div>
        <h2>Map Healjour tests & packages to Flabs: {label}</h2>
        <p>{tab === "test"
          ? `${mappedCount} of ${view?.healjourTests.length ?? 0} tests mapped. Unmapped tests are sent to Flabs by name.`
          : `${mappedPackageCount} of ${view?.healjourPackages.length ?? 0} packages mapped. Unmapped packages are sent to Flabs by name.`}</p>
      </div>
      <div className="heading-actions">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void autoMatch()}><RefreshCw size={13} /> Auto-match by code</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>Close</Button>
      </div>
    </div>

    <div className="mapping-corporate">
      <label className="field"><span>Show tests & packages for corporate</span>
        <select value={corporateId} disabled={busy} onChange={e => chooseCorporate(e.target.value)}>
          <option value="">Standard price (the account's own list)</option>
          {corporates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <small>{corporateId
        ? `Showing ${view?.healjourTests.length ?? 0} tests and ${view?.flabsPackages.length ?? 0} Flabs packages with ${corporates.find(c => c.id === corporateId)?.name ?? "this corporate"}'s prices.`
        : corporates.length ? "Pick a corporate to see its tests and packages with its prices." : "This account has no corporates to choose from."}</small>
    </div>

    <div className="mapping-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === "test"} className={tab === "test" ? "on" : ""} onClick={() => setTab("test")}>Tests ({view?.healjourTests.length ?? 0})</button>
      <button type="button" role="tab" aria-selected={tab === "package"} className={tab === "package" ? "on" : ""} onClick={() => setTab("package")}>Packages ({view?.healjourPackages.length ?? 0})</button>
    </div>

    <div className="form-grid">
      <label className="field"><span>{tab === "test" ? "Search Healjour tests" : "Search packages (or a test inside one)"}</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or code" /></label>
    </div>

    {error && <div className="access-message error"><X size={16} />{error}<Button className="h-auto" variant="ghost" onClick={() => setError("")}>Dismiss</Button></div>}
    {notice && <div className="access-message success"><CheckCircle2 size={16} />{notice}<Button className="h-auto" variant="ghost" onClick={() => setNotice("")}>Dismiss</Button></div>}

    {tab === "test" ? <div className="access-table-wrap"><table className="access-table mapping-table-wide">
      <thead><tr><th>HEALJOUR TEST</th><th>FLABS TEST</th><th>STATUS</th><th /></tr></thead>
      <tbody>
        {visible.map(t => {
          const choice = picked[`test:${t.code}`] ?? t.mapping?.flabsId ?? "";
          return <tr key={t.code}>
            <td><b>{t.name}</b><small><code>{t.code}</code>{t.loinc ? ` · LOINC ${t.loinc}` : ""}</small></td>
            <td>
              <FlabsPicker tests={view?.flabsTests ?? []} value={choice} disabled={busy} onChange={id => setPicked(p => ({ ...p, [`test:${t.code}`]: id }))} />
              {!t.mapping && t.suggestions.length > 0 && <div className="suggestions">
                <small>Suggested:</small>
                {t.suggestions.map(s => <Button variant="ghost" key={s._id} className="h-auto suggestion-chip" onClick={() => setPicked(p => ({ ...p, [`test:${t.code}`]: s._id }))}>{s.name} ({s.code || "—"})</Button>)}
              </div>}
            </td>
            <td>
              {t.mapping
                ? <span className={`access-status ${t.mapping.source === "manual" ? "approved" : "active"}`}>{t.mapping.source === "manual" ? "Manual" : "Auto"} · ₹{t.mapping.flabsCost}</span>
                : <span className="access-status pending">Not mapped</span>}
            </td>
            <td className="mapping-actions">
              <Button variant="default" size="sm" disabled={busy || !choice || choice === t.mapping?.flabsId} onClick={() => void save("test", t.code, choice)}><Save size={13} /> Save</Button>
              {t.mapping && <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove("test", t.code)}><Trash2 size={13} /></Button>}
            </td>
          </tr>;
        })}
      </tbody>
    </table></div> : <div className="access-table-wrap"><table className="access-table mapping-table-wide">
      <thead><tr><th>HEALJOUR PACKAGE</th><th>FLABS PACKAGE</th><th>STATUS</th><th /></tr></thead>
      <tbody>
        {visiblePackages.length === 0 && <tr><td colSpan={4}><small>{view?.healjourPackages.length ? "No package matches." : "No packages yet. Add them in Test Catalog → Packages."}</small></td></tr>}
        {visiblePackages.map(p => {
          const choice = picked[`package:${p.code}`] ?? p.mapping?.flabsId ?? "";
          return <tr key={p.code}>
            <td>
              <b>{p.name}</b><small><code>{p.code}</code> · ₹{p.price}</small>
              <small className="pkg-tests" title={p.includedTests.map(t => `${t.name} (${t.code})`).join(", ")}>
                Includes {p.includedTests.length} test{p.includedTests.length === 1 ? "" : "s"}: {p.includedTests.slice(0, 4).map(t => t.name).join(", ")}{p.includedTests.length > 4 ? ` +${p.includedTests.length - 4} more` : ""}
              </small>
            </td>
            <td>
              <FlabsPicker tests={view?.flabsPackages ?? []} value={choice} disabled={busy} onChange={id => setPicked(prev => ({ ...prev, [`package:${p.code}`]: id }))} placeholder="Type a Flabs package name or code…" />
              {!p.mapping && p.suggestions.length > 0 && <div className="suggestions">
                <small>Suggested:</small>
                {p.suggestions.map(s => <Button variant="ghost" key={s._id} className="h-auto suggestion-chip" onClick={() => setPicked(prev => ({ ...prev, [`package:${p.code}`]: s._id }))}>{s.name} ({s.code || "—"})</Button>)}
              </div>}
            </td>
            <td>
              {p.mapping
                ? <span className={`access-status ${p.mapping.source === "manual" ? "approved" : "active"}`}>{p.mapping.source === "manual" ? "Manual" : "Auto"} · ₹{p.mapping.flabsCost}</span>
                : <span className="access-status pending">Not mapped</span>}
            </td>
            <td className="mapping-actions">
              <Button variant="default" size="sm" disabled={busy || !choice || choice === p.mapping?.flabsId} onClick={() => void save("package", p.code, choice)}><Save size={13} /> Save</Button>
              {p.mapping && <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove("package", p.code)}><Trash2 size={13} /></Button>}
            </td>
          </tr>;
        })}
      </tbody>
    </table></div>}
  </section>;
}

/** Type to search this account's Flabs tests; matching tests appear in a list under the box. */
function FlabsPicker({ tests, value, onChange, disabled, placeholder = "Type a Flabs test name or code…" }: { tests: FlabsTest[]; value: string; onChange: (id: string) => void; disabled?: boolean; placeholder?: string }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = tests.find(t => t._id === value);
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return tests.slice(0, 8);
    return tests.filter(t => t.name.toLowerCase().includes(q) || (t.code ?? "").toLowerCase().includes(q)).slice(0, 8);
  }, [tests, q]);

  return <div className="flabs-picker">
    <input
      className="flabs-picker-input"
      disabled={disabled}
      value={open ? query : selected ? `${selected.name} · ${selected.code || "no code"} · ₹${selected.cost}` : query}
      placeholder={placeholder}
      onFocus={() => { setOpen(true); setQuery(""); }}
      onBlur={() => setTimeout(() => setOpen(false), 150)}
      onChange={e => { setQuery(e.target.value); setOpen(true); }}
    />
    {open && <div className="flabs-picker-list">
      {matches.length === 0 && <div className="flabs-picker-empty">No Flabs test matches "{query}"</div>}
      {matches.map(t => <Button variant="ghost" key={t._id} className={cn("h-auto", `flabs-picker-item ${t._id === value ? "is-selected" : ""}`)} onMouseDown={e => { e.preventDefault(); onChange(t._id); setOpen(false); setQuery(""); }}>
        <span>{t.name}</span><small>{t.code || "no code"} · ₹{t.cost}</small>
      </Button>)}
      {!q && tests.length > 8 && <div className="flabs-picker-empty">Type to see more of the {tests.length} tests</div>}
    </div>}
  </div>;
}
