import { useEffect, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";

export type ReferralItem = { id: string; name: string };
export type FlabsReferrals = {
  doctors: ReferralItem[]; hospitals: ReferralItem[];
  doctorsError?: string; hospitalsError?: string; fetchedAt?: string;
};

/** Referral doctors and hospitals of a Flabs account's branch (GET /client/crm/doctors and /hospitals). */
/** branchId: another branch of the account's Flabs login (each branch has its own doctors and hospitals). */
export function useFlabsReferrals(connectionId: string, branchId?: string) {
  const [data, setData] = useState<FlabsReferrals | null>(null);
  const [loading, setLoading] = useState(false);
  // Each branch has its own doctors and hospitals: an answer for a branch no longer chosen is ignored.
  const current = useRef("");
  const load = async (fresh = false) => {
    if (!connectionId) return;
    const key = `${connectionId}|${branchId ?? ""}`;
    current.current = key;
    setLoading(true);
    try {
      const res = await fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/referrals?${new URLSearchParams({ ...(fresh ? { fresh: "1" } : {}), ...(branchId ? { branchID: branchId } : {}) })}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not load doctors and hospitals.");
      if (current.current === key) setData(d);
    } catch (e) {
      const error = e instanceof Error ? e.message : "Could not load doctors and hospitals.";
      if (current.current === key) setData({ doctors: [], hospitals: [], doctorsError: error, hospitalsError: error });
    } finally { if (current.current === key) setLoading(false); }
  };
  useEffect(() => { setData(null); void load(); }, [connectionId, branchId]);
  return { data, loading, reload: () => load(true) };
}

/**
 * Search-and-pick one referral doctor or hospital from Flabs. The lists can hold thousands of names,
 * so only the first 50 matches are shown. `extra` are saved entries not (or no longer) in Flabs' list.
 */
export default function FlabsReferralPicker({ kind, items, extra = [], error, loading, value, onChange, onReload }: {
  kind: "doctor" | "hospital" | "corporate"; items: ReferralItem[]; extra?: ReferralItem[]; error?: string; loading?: boolean;
  value: string; onChange: (id: string) => void; onReload?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const all = [...items, ...extra.filter(e => !items.some(i => i.id === e.id))];
  const chosen = all.find(i => i.id === value);
  const q = query.trim().toLowerCase();
  const shown = (q ? all.filter(i => i.name.toLowerCase().includes(q) || i.id.toLowerCase() === q) : all).slice(0, 50);
  const label = kind;

  if (value && !open) {
    return <div className="ref-pick-chosen">
      <span><b>{chosen?.name ?? value}</b><small>Flabs ID {value}</small></span>
      <button type="button" className="ref-pick-clear" aria-label={`Clear ${label}`} onClick={() => onChange("")}><X size={14} /></button>
    </div>;
  }
  return <div className="ref-pick">
    <div className="ref-pick-bar">
      <input value={query} onChange={e => { setQuery(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        placeholder={loading ? `Loading ${label}s from Flabs…` : all.length ? `Search ${all.length} ${label}s` : `No ${label}s in Flabs`} />
      {onReload && <button type="button" className="ref-pick-reload" title={`Reload ${label}s from Flabs`} disabled={loading} onClick={onReload}><RefreshCw size={13} className={loading ? "spin" : ""} /></button>}
    </div>
    {open && all.length > 0 && <div className="ref-pick-list" role="listbox" aria-label={`Flabs ${label}s`}>
      {shown.map(i => <button type="button" role="option" aria-selected={i.id === value} key={i.id} className="ref-pick-item"
        onClick={() => { onChange(i.id); setQuery(""); setOpen(false); }}>
        <b>{i.name || i.id}</b>
      </button>)}
      {shown.length === 0 && <p className="delivery-reason">No {label} matches "{query}".</p>}
      {!q && all.length > 50 && <small className="muted">Showing 50 of {all.length}. Type to search.</small>}
    </div>}
    {error && <small className="ref-pick-error">Flabs: {error}</small>}
  </div>;
}
