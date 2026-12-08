import { Button } from "@/components/ui/button";
import { useRef, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, MapPin, Pencil, Phone, Plus, Send, X } from "lucide-react";
import DateTimeField from "./DateTimeField";
import { MapEditor, type FlabsCatalog, type MapItem } from "./PreBookingForm";
import { DEFAULT_FIELDS, normalizeFields, resolveDefault, type FieldConfig } from "./bookingFields";
import { fetchCorporates, type CorporateMapping, type FlabsCorporate } from "./FlabsCorporates";
import FlabsConnect from "./FlabsConnect";
import FlabsReferralPicker, { useFlabsReferrals } from "./FlabsReferralPicker";

type Connection = { id: string; label: string; branchId: string | null; phase: "lead" | "booking"; party: { field: string; id: string } | null; isDefault: boolean };
type Option = { code: string; name: string; price: number; mapped: boolean; flabsCost?: number | null };
type PackageOption = { code: string; name: string; price: number; testCodes: string[]; mapped: boolean };
type FlabsPackageOption = { id: string; name: string; code: string | null; price: number; testCount: number; tests: string[] };
type Options = { connection: Connection; tests: Option[]; packages: PackageOption[]; flabsPackages: FlabsPackageOption[] };
type Row = { name: string; amount: string };
type FlabsBranch = { branchID: string; name: string; contact?: string; address: string; location: { lat: number; lng: number } | null; serviceablePincodes: string[] };
type BranchInfo = {
  ok: boolean; error?: string; branches: FlabsBranch[]; current: FlabsBranch | null; accountBranchId?: string | null;
  pincode: null | { pincode: string; servesCurrent: boolean; serving: FlabsBranch[]; accounts: Array<{ id: string; label: string; branchId: string; branchName: string }> };
};
type Result = {
  ok: boolean; message?: string; error?: string; integratorID?: string; leadId?: string; phase?: string;
  mappedTests?: string[]; unmappedTests?: string[]; mappedPackages?: string[]; unmappedPackages?: string[];
};

const PARTY_FIELDS = [
  { value: "", label: "None" },
  { value: "referredOrganization", label: "Referring doctor (referredOrganization)" },
  { value: "referredHospitalOrganization", label: "Referring hospital (referredHospitalOrganization)" }
];

/** Manual lead/booking entry for Flabs CRM. Every field here maps to the Flabs Create Lead API. */
export default function FlabsBookingForm() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectionId, setConnectionId] = useState("");
  // Branch (lab) for this lead or booking. "" = the account's own branch; a Flabs login can serve many.
  const [branchId, setBranchId] = useState("");
  const branchQ = branchId ? `branchID=${encodeURIComponent(branchId)}` : "";
  const [options, setOptions] = useState<Options | null>(null);
  const [f, setF] = useState({
    first_name: "", last_name: "", designation: "", contact: "", country_code: "91", email: "",
    age: "", age_type: "year", gender: "", weight: "", height: "", address: "", pincode: "", googleLocation: "",
    aadhaar_number: "", insurance_number: "", uhid: "", passport_number: "",
    owner_name: "", breed: "", category: "",
    integratorID: "", phase: "", source: "healjour", priority: "medium",
    partyField: "", partyId: "", corporateUser: "",
    discountAmount: "0", totalAmount: "",
    bookingType: "", scheduledAt: "", specialInstructions: "", paymentStatus: "Pending", paymentMode: "",
    customFields: ""
  });
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });

  const [testCodes, setTestCodes] = useState<string[]>([]);
  const [packageCodes, setPackageCodes] = useState<string[]>([]);
  const [flabsPackageIds, setFlabsPackageIds] = useState<string[]>([]);
  const [accountModal, setAccountModal] = useState<null | "add" | "edit">(null);
  const [accountVersion, setAccountVersion] = useState(0); // bumped after an account is added or edited
  useEffect(() => {
    if (!accountModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAccountModal(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accountModal]);
  const [flabsPackageSearch, setFlabsPackageSearch] = useState("");
  const [unmappedTests, setUnmappedTests] = useState<Row[]>([]);
  const [unmappedPackages, setUnmappedPackages] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [toastOpen, setToastOpen] = useState(false);
  // Flabs corporates of the chosen account, for the "Corporate" party (sent as corporateUser).
  const [corp, setCorp] = useState<{ corporates: FlabsCorporate[]; mappings: CorporateMapping[]; error?: string } | null>(null);
  // Each branch has its own corporates: an answer for a branch (or account) no longer chosen is ignored.
  const corpFor = useRef("");
  const loadCorporates = async (id: string) => {
    const key = `${id}|${branchId}`;
    corpFor.current = key;
    try {
      const d = await fetchCorporates(id, branchId || undefined);
      if (corpFor.current === key) setCorp({ corporates: d.corporates, mappings: d.mappings, error: d.error });
    } catch (e) {
      if (corpFor.current === key) setCorp({ corporates: [], mappings: [], error: e instanceof Error ? e.message : "Could not load corporates." });
    }
  };
  useEffect(() => {
    setCorp(null);
    setF(prev => ({ ...prev, corporateUser: "" }));
    setAddingCorp(false);
    if (connectionId) void loadCorporates(connectionId);
  }, [connectionId, branchId]);
  useEffect(() => { setBranchId(""); }, [connectionId]);
  // Doctors, hospitals, corporates and Flabs packages belong to a branch: clear the old branch's choices.
  useEffect(() => { setF(prev => ({ ...prev, partyId: "", corporateUser: "" })); setFlabsPackageIds([]); }, [branchId]);
  const [addingCorp, setAddingCorp] = useState(false);
  const [newCorp, setNewCorp] = useState({ flabsId: "", healjourName: "", healjourCode: "" });
  const [corpBusy, setCorpBusy] = useState(false);
  const [corpError, setCorpError] = useState("");
  /** Adds one corporate client (Healjour name → Flabs corporate of this account) and selects it for the booking. */
  const saveNewCorp = async () => {
    if (!connectionId || !corp) return;
    setCorpBusy(true); setCorpError("");
    try {
      const mappings = [
        ...corp.mappings.map(m => ({ healjourName: m.healjourName, healjourCode: m.healjourCode || undefined, flabsId: m.flabsId, flabsName: m.flabsName })),
        { healjourName: newCorp.healjourName.trim(), healjourCode: newCorp.healjourCode.trim() || undefined, flabsId: newCorp.flabsId }
      ];
      const res = await fetch(`/api/flabs/connections/${connectionId}/corporate-mappings`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mappings, ...(branchId ? { branchID: branchId } : {}) })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the corporate.");
      await loadCorporates(connectionId);
      setF(prev => ({ ...prev, corporateUser: newCorp.flabsId }));
      setNewCorp({ flabsId: "", healjourName: "", healjourCode: "" });
      setAddingCorp(false);
    } catch (e) {
      setCorpError(e instanceof Error ? e.message : "Could not save the corporate.");
    } finally {
      setCorpBusy(false);
    }
  };
  const unmappedFlabsCorporates = (corp?.corporates ?? []).filter(c => !corp?.mappings.some(m => m.flabsId === c.id));
  // A successful booking shows a notification at the top of the screen for a few seconds.
  useEffect(() => {
    if (!result?.ok) return;
    setToastOpen(true);
    const t = setTimeout(() => setToastOpen(false), 7000);
    return () => clearTimeout(t);
  }, [result]);

  /** keepCurrent: after an add or edit, stay on the chosen account if it still exists. */
  const loadConnections = async (keepCurrent = false) => {
    const res = await fetch("/api/flabs/connections");
    if (!res.ok) return;
    const data = await res.json();
    setConnections(data.connections);
    if (keepCurrent && data.connections.some((c: Connection) => c.id === connectionId)) return;
    const def = data.connections.find((c: Connection) => c.isDefault) ?? data.connections[0];
    setConnectionId(def ? def.id : "");
  };
  useEffect(() => { void loadConnections(); }, []);

  const referrals = useFlabsReferrals(connectionId, branchId || undefined);
  // Healjour doctor / hospital clients of this account (name → Flabs ID), shown next to the Flabs names.
  type SavedRef = { name: string; flabsId: string; branchId?: string };
  const [refSavedAll, setRefSaved] = useState<{ doctors: SavedRef[]; hospitals: SavedRef[] }>({ doctors: [], hospitals: [] });
  const [refNote, setRefNote] = useState("");
  const loadRefSaved = async (id: string) => {
    const res = await fetch(`/api/flabs/connections/${encodeURIComponent(id)}/prebooking-settings`);
    if (res.ok) { const s = (await res.json()).settings; setRefSaved({ doctors: s.doctors ?? [], hospitals: s.hospitals ?? [] }); }
  };
  useEffect(() => { setRefSaved({ doctors: [], hospitals: [] }); setRefNote(""); if (connectionId) void loadRefSaved(connectionId); }, [connectionId]);
  /** Saves the chosen Flabs doctor/hospital as a Healjour client of this account (no Flabs create API exists). */
  const saveAsHealjour = async (kind: "doctors" | "hospitals", item: { id: string; name: string }) => {
    setRefNote("");
    const rows = [...refSaved[kind].map(r => ({ name: r.name, flabsId: r.flabsId })), { name: item.name, flabsId: item.id }];
    const res = await fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/referral-mappings/${kind}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows, ...(branchId ? { branchID: branchId } : {}) })
    });
    const d = await res.json();
    if (!res.ok || d.ok === false) { setRefNote(d.error || "Could not save."); return; }
    await loadRefSaved(connectionId);
    setRefNote(`${item.name} saved as a Healjour ${kind === "doctors" ? "doctor" : "hospital"}.`);
  };
  // The account's Flabs branch (address, pincodes) and whether it collects from the patient's pincode.
  const [branchInfo, setBranchInfo] = useState<BranchInfo | null>(null);
  const pin = (f.pincode ?? "").replace(/\D/g, "");
  const pinReady = /^\d{6}$/.test(pin) ? pin : "";
  useEffect(() => {
    setBranchInfo(null);
    if (!connectionId) return;
    let live = true;
    const t = setTimeout(() => void (async () => {
      const res = await fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/branches?${[pinReady ? `pincode=${pinReady}` : "", branchQ].filter(Boolean).join("&")}`);
      if (res.ok && live) setBranchInfo(await res.json());
    })(), pinReady ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [connectionId, pinReady, accountVersion, branchId]);
  // All branches of the login (kept while the branch changes, so the dropdown does not flicker).
  const [branchList, setBranchList] = useState<FlabsBranch[]>([]);
  const [accountBranchId, setAccountBranchId] = useState("");
  // Only the saved doctors/hospitals of the chosen branch (rows without a branch belong to the account's own branch).
  const thisBranch = branchId || accountBranchId;
  const ofBranch = (r: SavedRef) => (r.branchId || accountBranchId) === thisBranch;
  const refSaved = { doctors: refSavedAll.doctors.filter(ofBranch), hospitals: refSavedAll.hospitals.filter(ofBranch) };
  useEffect(() => { setBranchList([]); setAccountBranchId(""); }, [connectionId]);
  useEffect(() => {
    if (branchInfo?.ok && branchInfo.branches.length) setBranchList(branchInfo.branches);
    if (branchInfo?.accountBranchId) setAccountBranchId(branchInfo.accountBranchId);
  }, [branchInfo]);
  const [optionsVersion, setOptionsVersion] = useState(0); // bumped after a mapping is saved

  // The Flabs packages shown depend on the corporate chosen in the form (its prices), so reload when it changes.
  useEffect(() => {
    if (!connectionId) return;
    void (async () => {
      const corporate = f.corporateUser ? `&corporateUser=${encodeURIComponent(f.corporateUser)}` : "";
      const res = await fetch(`/api/flabs/booking-options?connectionId=${encodeURIComponent(connectionId)}${corporate}${branchQ ? `&${branchQ}` : ""}`);
      if (res.ok) setOptions(await res.json());
    })();
  }, [connectionId, optionsVersion, accountVersion, f.corporateUser, branchId]);

  useEffect(() => { setTestCodes([]); setPackageCodes([]); setFlabsPackageIds([]); }, [connectionId]);

  const toggle = (list: string[], code: string, set: (v: string[]) => void) =>
    set(list.includes(code) ? list.filter(c => c !== code) : [...list, code]);

  const connection = options?.connection;
  const partyLocked = Boolean(connection?.party);
  const selectedTotal =
    (options?.tests.filter(t => testCodes.includes(t.code)).reduce((s, t) => s + (t.flabsCost ?? t.price), 0) ?? 0) +
    (options?.packages.filter(p => packageCodes.includes(p.code)).reduce((s, p) => s + p.price, 0) ?? 0) +
    (options?.flabsPackages?.filter(p => flabsPackageIds.includes(p.id)).reduce((s, p) => s + p.price, 0) ?? 0) +
    unmappedTests.reduce((s, r) => s + (Number(r.amount) || 0), 0) +
    unmappedPackages.reduce((s, r) => s + (Number(r.amount) || 0), 0);

  // Razorpay "pay first, then book": the booking waits until the patient pays the link.
  const [payFirst, setPayFirst] = useState(true);
  const [paid, setPaid] = useState<PayFirstState | null>(null);
  const amountDue = f.totalAmount ? Number(f.totalAmount) : Math.max(0, selectedTotal - (Number(f.discountAmount) || 0));
  const usePayFirst = f.paymentMode === "Razorpay UPI" && f.paymentStatus !== "Paid" && payFirst;

  const submit = async () => {
    setBusy(true); setError(""); setResult(null);
    try {
      // Admin-added fields go to Flabs as customFields, together with the JSON typed in the form.
      const typed: Record<string, string | number | boolean> = f.customFields.trim() ? JSON.parse(f.customFields) : {};
      const fromFields = Object.fromEntries(fields.filter(fc => fc.custom && (cv[fc.key] ?? "").trim()).map(fc => [fc.key, cv[fc.key].trim()]));
      const merged = { ...typed, ...fromFields };
      const customFields = Object.keys(merged).length ? merged : undefined;
      const body = {
        connectionId,
        integratorID: f.integratorID || undefined,
        first_name: f.first_name,
        last_name: f.last_name || undefined,
        designation: f.designation || undefined,
        contact: f.contact,
        country_code: f.country_code || "91",
        email: f.email || undefined,
        age: Number(f.age),
        age_type: f.age_type,
        gender: f.gender || undefined,
        weight: f.weight ? Number(f.weight) : undefined,
        height: f.height ? Number(f.height) : undefined,
        address: f.address || undefined,
        pincode: f.pincode || undefined,
        googleLocation: f.googleLocation || undefined,
        aadhaar_number: f.aadhaar_number || undefined,
        insurance_number: f.insurance_number || undefined,
        uhid: f.uhid || undefined,
        passport_number: f.passport_number || undefined,
        owner_name: f.owner_name || undefined,
        breed: f.breed || undefined,
        category: f.category || undefined,
        phase: f.phase || undefined,
        source: f.source || undefined,
        priority: f.priority || undefined,
        ...(!partyLocked && f.partyField && f.partyId ? { [f.partyField]: f.partyId } : {}),
        ...(f.corporateUser && connection?.party?.field !== "corporateUser" ? { corporateUser: f.corporateUser } : {}),
        tests: testCodes.map(code => ({ code })),
        packages: packageCodes.map(code => ({ code })),
        flabsPackages: flabsPackageIds.map(id => {
          const p = options?.flabsPackages?.find(x => x.id === id);
          return { id, price: p?.price ?? 0, ...(p?.name ? { name: p.name.slice(0, 120) } : {}) };
        }),
        unmappedTests: unmappedTests.filter(r => r.name).map(r => ({ name: r.name, cost: Number(r.amount) || 0 })),
        unmappedPackages: unmappedPackages.filter(r => r.name).map(r => ({ name: r.name, price: Number(r.amount) || 0 })),
        discountAmount: Number(f.discountAmount) || 0,
        totalAmount: f.totalAmount ? Number(f.totalAmount) : undefined,
        bookingType: f.bookingType || undefined,
        scheduledAt: f.scheduledAt ? new Date(f.scheduledAt).toISOString() : undefined,
        specialInstructions: f.specialInstructions || undefined,
        paymentStatus: f.paymentStatus || undefined,
        paymentMode: f.paymentMode || undefined,
        customFields,
        ...(branchId ? { branchID: branchId } : {})
      };
      if (usePayFirst) {
        if (amountDue < 1) throw new Error("The amount to collect is ₹0. Add services or enter the total.");
        const res = await fetch("/api/flabs/bookings/pay-first", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, amount: amountDue }) });
        const d = await res.json();
        if (!res.ok || !d.ok) throw new Error(d.error || "Could not create the payment link.");
        setPaid(d.booking);
        return;
      }
      const res = await fetch("/api/flabs/bookings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data: Result = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Booking was not sent.");
      setResult(data);
    } catch (e) {
      setError(e instanceof SyntaxError ? "Custom fields must be valid JSON." : e instanceof Error ? e.message : "Booking was not sent.");
    } finally {
      setBusy(false);
    }
  };

  // Patient fields (built-in + admin-added), as configured in "Form settings".
  const [fields, setFields] = useState<FieldConfig[]>(normalizeFields(DEFAULT_FIELDS));
  const [cv, setCv] = useState<Record<string, string>>({});
  // Pre-fills fields that have a default set in "Form settings". Values already typed are kept.
  const applyDefaults = (list: FieldConfig[]) => {
    setF(prev => {
      const next: Record<string, unknown> = { ...prev };
      for (const fc of list) if (!fc.custom && fc.defaultValue && !String((prev as Record<string, unknown>)[fc.key] ?? "").trim()) next[fc.key] = resolveDefault(fc);
      return next as typeof prev;
    });
    setCv(prev => {
      const next = { ...prev };
      for (const fc of list) if (fc.custom && fc.defaultValue && !(prev[fc.key] ?? "").trim()) next[fc.key] = resolveDefault(fc);
      return next;
    });
  };
  useEffect(() => {
    void (async () => {
      try {
        const r = await fetch("/api/booking-form/settings");
        if (!r.ok) return;
        const d = await r.json();
        if (d.fields) {
          const list = normalizeFields(d.fields);
          setFields(list);
          applyDefaults(list);
        }
      } catch { /* keep the default fields */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const valueOf = (fc: FieldConfig) => (fc.custom ? cv[fc.key] ?? "" : String((f as Record<string, unknown>)[fc.key] ?? ""));
  const emptyField = (fc: FieldConfig) => (fc.key === "contact" ? !/^\d{10}$/.test(f.contact) : !valueOf(fc).trim());

  // Required items that are still empty. Shown to the user so they know what to fill before sending.
  const missing = [
    !connectionId && "Flabs account",
    ...fields.filter(fc => fc.visible && fc.required && emptyField(fc)).map(fc => (fc.key === "contact" ? "Mobile number (10 digits)" : fc.label)),
    /T$/.test(f.scheduledAt) && "Booking time",
    (testCodes.length + packageCodes.length + flabsPackageIds.length +
      unmappedTests.filter(r => r.name).length + unmappedPackages.filter(r => r.name).length) === 0 && "At least one test or package"
  ].filter(Boolean) as string[];
  const [showMissing, setShowMissing] = useState(false);
  const [warnToast, setWarnToast] = useState(false);
  const sendClick = () => {
    if (missing.length) {
      setShowMissing(true);
      setWarnToast(true);
      window.setTimeout(() => setWarnToast(false), 6000);
      window.setTimeout(() => document.querySelector(".field-missing")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
      return;
    }
    void submit();
  };
  const bookingTypeField = fields.find(fc => fc.key === "bookingType") ?? DEFAULT_FIELDS.find(fc => fc.key === "bookingType")!;
  const isMissing = (fc: FieldConfig) => showMissing && fc.visible && fc.required && emptyField(fc);

  /** One patient field, drawn from its settings (label, type, options, required). */
  const renderPatientField = (fc: FieldConfig) => {
    const cls = `field${fc.type === "textarea" || fc.key === "address" ? " full" : ""}${isMissing(fc) ? " field-missing" : ""}`;
    const label = <span>{fc.label}{fc.required ? " *" : ""}</span>;
    const onText = (e: { target: { value: string } }) => (fc.custom ? setCv({ ...cv, [fc.key]: e.target.value }) : set(fc.key as keyof typeof f)(e));
    if (fc.key === "contact") return <label key={fc.key} className={cls}>{label}
      <div className="phone-input">
        <span className="phone-prefix">+{f.country_code || "91"}</span>
        <input value={f.contact} onChange={e => setF({ ...f, contact: e.target.value.replace(/\D/g, "").slice(0, 10) })} placeholder="10-digit mobile" inputMode="numeric" maxLength={10} />
      </div>
      <small>Country code +{f.country_code || "91"}; enter only the 10-digit mobile number.</small>
    </label>;
    if (fc.type === "select") return <label key={fc.key} className={cls}>{label}
      <select value={valueOf(fc)} onChange={onText}><option value="">—</option>{(fc.options ?? []).map(o => <option key={o} value={o}>{o}</option>)}</select>
    </label>;
    if (fc.type === "textarea") return <label key={fc.key} className={cls}>{label}<textarea rows={2} value={valueOf(fc)} onChange={onText} /></label>;
    if (fc.type === "datetime") return <label key={fc.key} className={cls}>{label}
      <DateTimeField value={valueOf(fc)} onChange={v => (fc.custom ? setCv({ ...cv, [fc.key]: v }) : setF({ ...f, [fc.key]: v } as typeof f))} />
    </label>;
    return <label key={fc.key} className={cls}>{label}
      <input type={fc.type === "number" ? "number" : fc.type === "date" ? "date" : "text"} min={fc.type === "number" ? 0 : undefined} value={valueOf(fc)} onChange={onText} />
    </label>;
  };

  if (connections.length === 0) {
    return <div className="content">
      <div className="empty-state"><b>First connect a Flabs account</b><p>Add the lab's Flabs login below. Then you can send bookings from here.</p></div>
      <FlabsConnect canPrebook={false} addOnly onChanged={() => void loadConnections()} />
    </div>;
  }

  return <div className="content core-page flabs-theme">
    <div className="page-heading">
      <div>
        <div className="eyebrow">ORDERS & BOOKINGS</div>
        <h1>New lead / booking in Flabs</h1>
        <p>Create a clean patient record, select services, and send it to Flabs CRM in a few steps.</p>
      </div>
    </div>

    <div className="booking-layout">
      <div className="booking-main">
        <section className="access-card">
          <div className="access-card-head"><div><h2>1. Patient details</h2><p>Fields marked * are required.</p></div></div>
          <div className="form-grid">
            {fields.filter(fc => fc.visible && fc.key !== "bookingType").map(fc => renderPatientField(fc))}
          </div>
        </section>

        <section className="access-card">
          <div className="access-card-head"><div><h2>2. Lead and workflow</h2><p>Set the lead phase, source, and party mapping.</p></div></div>
          <div className="form-grid">
            <label className="field"><span>Integrator ID</span><input value={f.integratorID} onChange={set("integratorID")} placeholder="Optional custom ID" /><small>Used for downstream tracking and webhooks.</small></label>
            <label className="field"><span>Phase</span>
              <select value={f.phase} onChange={set("phase")}><option value="">Account default ({connection?.phase ?? "booking"})</option><option value="lead">Lead (in funnel)</option><option value="booking">Booking (confirmed)</option></select>
            </label>
            <label className="field"><span>Priority</span>
              <select value={f.priority} onChange={set("priority")}><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
            </label>
            <label className="field"><span>Source</span><input value={f.source} onChange={set("source")} placeholder="facebook_ads / website / healjour" /></label>
            {connection?.party?.field !== "corporateUser" && <div className="field"><span>Corporate client</span>
              {/* Same as doctors: search every Flabs corporate of this account; Healjour names show next to mapped ones. */}
              <FlabsReferralPicker kind="corporate" loading={!corp} error={corp?.error}
                items={(corp?.corporates ?? []).map(c => {
                  const m = corp?.mappings.find(x => x.flabsId === c.id);
                  return { id: c.id, name: m && m.healjourName !== c.name ? `${c.name} (Healjour: ${m.healjourName})` : c.name };
                })}
                extra={(corp?.mappings ?? []).map(m => ({ id: m.flabsId, name: m.flabsName || m.healjourName }))}
                value={f.corporateUser} onChange={id => setF(prev => ({ ...prev, corporateUser: id }))}
                onReload={() => { setCorp(null); void loadCorporates(connectionId); }} />
              {corp && corp.corporates.length > 0 && !addingCorp && unmappedFlabsCorporates.length > 0 && <button type="button" className="ref-pick-add" onClick={() => { setAddingCorp(true); setCorpError(""); }}>
                <Plus size={12} /> Also add as a Healjour corporate client
              </button>}
              {addingCorp && <div className="corp-add">
                <label className="field"><span>Flabs corporate *</span>
                  <select value={newCorp.flabsId} onChange={e => setNewCorp({ ...newCorp, flabsId: e.target.value })}>
                    <option value="">Choose</option>
                    {unmappedFlabsCorporates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select></label>
                <label className="field"><span>Corporate client name in Healjour *</span>
                  <input value={newCorp.healjourName} onChange={e => setNewCorp({ ...newCorp, healjourName: e.target.value })} placeholder="e.g. Acme Pvt Ltd" /></label>
                <label className="field"><span>Code (optional)</span>
                  <input value={newCorp.healjourCode} onChange={e => setNewCorp({ ...newCorp, healjourCode: e.target.value })} placeholder="e.g. ACME" /></label>
                {corpError && <div className="access-message error"><X size={14} />{corpError}</div>}
                <div className="corp-add-actions">
                  <Button variant="default" size="sm" disabled={corpBusy || !newCorp.flabsId || newCorp.healjourName.trim().length < 2} onClick={() => void saveNewCorp()}>{corpBusy ? "Saving…" : "Save corporate"}</Button>
                  <Button variant="outline" size="sm" disabled={corpBusy} onClick={() => { setAddingCorp(false); setCorpError(""); }}>Cancel</Button>
                </div>
              </div>}
            </div>}
            {!partyLocked && <>
              <label className="field"><span>Referring doctor / hospital</span>
                <select value={f.partyField} onChange={e => setF({ ...f, partyField: e.target.value, partyId: "" })}>{PARTY_FIELDS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
              </label>
              {f.partyField && (() => {
                const kind = f.partyField === "referredOrganization" ? "doctor" : "hospital";
                const listKey = kind === "doctor" ? "doctors" : "hospitals";
                const saved = refSaved[listKey];
                const flabsItems = (kind === "doctor" ? referrals.data?.doctors : referrals.data?.hospitals) ?? [];
                const items = flabsItems.map(i => {
                  const m = saved.find(s => s.flabsId === i.id);
                  return { id: i.id, name: m && m.name !== i.name ? `${i.name} (Healjour: ${m.name})` : i.name };
                });
                const chosen = flabsItems.find(i => i.id === f.partyId);
                const listError = kind === "doctor" ? referrals.data?.doctorsError : referrals.data?.hospitalsError;
                return <div className="field"><span>{kind === "doctor" ? "Referring doctor" : "Referring hospital"} *</span>
                  {items.length || referrals.loading || !referrals.data
                    ? <><FlabsReferralPicker kind={kind} items={items} error={listError} loading={referrals.loading}
                        extra={saved.map(s => ({ id: s.flabsId, name: s.name }))}
                        value={f.partyId} onChange={id => setF(prev => ({ ...prev, partyId: id }))} onReload={() => void referrals.reload()} />
                      {chosen && !saved.some(s => s.flabsId === chosen.id) && <button type="button" className="ref-pick-add" onClick={() => void saveAsHealjour(listKey, chosen)}>
                        <Plus size={12} /> Save "{chosen.name}" as a Healjour {kind}
                      </button>}
                      {refNote && <small>{refNote}</small>}</>
                    : <><input value={f.partyId} onChange={set("partyId")} placeholder={`Flabs ${kind} ID`} />
                      <small>{listError ? `Flabs did not list ${kind}s (${listError}). Type the ID.` : `This branch has no ${kind}s in Flabs. Type the ID.`}</small></>}
                </div>;
              })()}
            </>}
            {partyLocked && <div className="field full"><small>This account already has a party set, so that one will be used automatically.</small></div>}
          </div>
        </section>

        <section className="access-card">
          <div className="access-card-head"><div><h2>3. Tests and packages</h2><p>Select from the Healjour catalog or add unmapped items.</p></div></div>
          <CatalogPicker
            label="Tests"
            placeholder="Search a test by name or code"
            items={options?.tests ?? []}
            selected={testCodes}
            onChange={setTestCodes}
            connectionId={connectionId} kind="test" creatable onMapped={() => setOptionsVersion(v => v + 1)}
            corporateUser={f.corporateUser || undefined} corporateName={corp?.corporates.find(c => c.id === f.corporateUser)?.name} branchId={branchId || undefined}
            describe={t => `₹${t.flabsCost ?? t.price} · ${t.mapped ? "mapped" : "unmapped"}`}
          />
          <CatalogPicker
            label="Packages"
            placeholder="Search a package by name or code"
            items={options?.packages ?? []}
            selected={packageCodes}
            onChange={setPackageCodes}
            connectionId={connectionId} kind="package" onMapped={() => setOptionsVersion(v => v + 1)}
            corporateUser={f.corporateUser || undefined} corporateName={corp?.corporates.find(c => c.id === f.corporateUser)?.name} branchId={branchId || undefined}
            describe={p => `₹${p.price} · ${p.mapped ? "mapped" : "unmapped"}`}
          />
          <div className="flabs-pkg-pick">
            <div className="flabs-pkg-head">
              <b>Flabs packages {connection?.party && <small>(priced for this account)</small>}</b>
              <small>{f.corporateUser ? "Corporate prices" : "Standard prices"} · {options?.flabsPackages?.length ?? 0} available</small>
            </div>
            <label className="corp-search flabs-pkg-search"><input value={flabsPackageSearch} onChange={e => setFlabsPackageSearch(e.target.value)} placeholder="Search a Flabs package or a test inside it" aria-label="Search Flabs packages" /></label>
            {!options && <small>Loading packages…</small>}
            {options && (options.flabsPackages?.length ?? 0) === 0 && <small>No Flabs packages for this account{f.corporateUser ? " and corporate" : ""}. Pick a corporate in the Corporate client field, or check the account's Flabs login.</small>}
            <div className="flabs-pkg-list">
              {(options?.flabsPackages ?? [])
                .filter(p => { const q = flabsPackageSearch.trim().toLowerCase(); return !q || p.name.toLowerCase().includes(q) || (p.code ?? "").toLowerCase().includes(q) || p.tests.some(t => t.toLowerCase().includes(q)); })
                .map(p => <label key={p.id} className={`flabs-pkg-item${flabsPackageIds.includes(p.id) ? " on" : ""}`} title={p.tests.join(", ")}>
                  <input type="checkbox" checked={flabsPackageIds.includes(p.id)} onChange={() => toggle(flabsPackageIds, p.id, setFlabsPackageIds)} />
                  <span><b>{p.name}</b><small>{p.code ? `${p.code} · ` : ""}{p.testCount} test{p.testCount === 1 ? "" : "s"} · ₹{p.price}</small></span>
                </label>)}
            </div>
          </div>
          <RowList title="Unmapped tests (name + amount)" rows={unmappedTests} setRows={setUnmappedTests} />
          <RowList title="Unmapped packages (name + amount)" rows={unmappedPackages} setRows={setUnmappedPackages} />
        </section>

        <section className="access-card">
          <div className="access-card-head"><div><h2>4. Payment and booking</h2><p>Leave the total empty to auto-calculate from the selected services.</p></div></div>
          <div className="form-grid">
            <label className="field"><span>Discount (₹)</span><input type="number" min="0" value={f.discountAmount} onChange={set("discountAmount")} /></label>
            <label className="field"><span>Total (₹) — auto: ₹{selectedTotal}</span><input type="number" min="0" value={f.totalAmount} onChange={set("totalAmount")} /></label>
            <label className="field"><span>Payment status</span>
              <select value={f.paymentStatus} onChange={set("paymentStatus")}><option>Pending</option><option>Paid</option><option>Pay Later</option></select>
            </label>
            <label className="field"><span>Payment mode</span>
              <select value={f.paymentMode} onChange={set("paymentMode")}><option value="">—</option><option>Razorpay UPI</option><option>Card</option><option>Cash</option></select>
            </label>
            {f.paymentMode === "Razorpay UPI" && f.paymentStatus !== "Paid" && <div className="field full pay-first-opt">
              <label className="sa-check"><input type="checkbox" checked={payFirst} onChange={e => setPayFirst(e.target.checked)} />
                <span><b>Collect payment first with Razorpay</b> · ₹{amountDue}<small>A Razorpay payment link is created for the patient. The {f.phase === "lead" ? "lead" : "booking"} is sent to Flabs automatically, marked Paid, as soon as the payment is confirmed. Untick to send it now as {f.paymentStatus}.</small></span>
              </label>
            </div>}
            {bookingTypeField.visible && <label className={`field${isMissing(bookingTypeField) ? " field-missing" : ""}`}><span>{bookingTypeField.label}{bookingTypeField.required ? " *" : ""}</span>
              <select value={f.bookingType} onChange={set("bookingType")}><option value="">—</option>{(bookingTypeField.options ?? []).map(o => <option key={o}>{o}</option>)}</select>
            </label>}
            <label className="field full"><span>Special instructions</span><textarea value={f.specialInstructions} onChange={set("specialInstructions")} rows={2} /></label>
            <label className="field full"><span>Custom fields (JSON, optional)</span><textarea value={f.customFields} onChange={set("customFields")} rows={2} placeholder='{"utm_campaign": "summer_sale"}' /></label>
          </div>
        </section>
      </div>

      <aside className="booking-sidebar">
        <section className="access-card">
          <div className="access-card-head"><div><h2>Account</h2><p>Flabs account and branch for this lead or booking.</p></div></div>
          <div className="acct-stack">
            <div className="field"><span>Flabs account *</span>
              <div className="account-pick">
                <select aria-label="Flabs account" value={connectionId} onChange={e => {
                  if (e.target.value === "__add__") { setAccountModal("add"); return; }
                  setConnectionId(e.target.value);
                }}>
                  {connections.map(c => <option key={c.id} value={c.id}>{c.label}{c.isDefault ? " (default)" : ""}</option>)}
                  <option value="__add__">+ Add a Flabs account…</option>
                </select>
                <Button variant="outline" size="sm" disabled={!connectionId} title="Edit this Flabs account" aria-label="Edit this Flabs account" onClick={() => setAccountModal("edit")}><Pencil size={14} /></Button>
              </div>
              <small>{connections.length} account{connections.length === 1 ? "" : "s"} connected · pick "+ Add a Flabs account" to connect another.</small>
            </div>
            {branchList.length > 1 && <div className="field"><span>Branch (lab) for this {f.phase === "lead" || (!f.phase && connection?.phase === "lead") ? "lead" : "booking"} *</span>
              <BranchSelect branches={branchList} value={branchId || accountBranchId} accountBranchId={accountBranchId}
                onChange={id => setBranchId(id === accountBranchId ? "" : id)} />
              <small>{branchList.length} branches under this login. Doctors, hospitals, corporates, packages and prices follow this branch.</small>
            </div>}
            {accountModal && <div className="flabs-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setAccountModal(null); }}>
              <div className="flabs-modal" role="dialog" aria-modal="true" aria-label={accountModal === "edit" ? "Edit Flabs account" : "Add a Flabs account"}>
                <div className="flabs-modal-head">
                  {accountModal === "edit"
                    ? <div><b>Edit Flabs account</b><small>Change the name, branch, how bookings are sent or the party. Leave Client ID and Secret empty to keep the saved login.</small></div>
                    : <div><b>Add a Flabs account</b><small>Connect another lab's Flabs login. It appears in the account list once saved.</small></div>}
                  <button type="button" className="flabs-modal-close" aria-label="Close" onClick={() => setAccountModal(null)}><X size={16} /></button>
                </div>
                <div className="flabs-modal-body">
                  <FlabsConnect key={accountModal} canPrebook={false} addOnly editId={accountModal === "edit" ? connectionId : undefined}
                    onChanged={() => { void loadConnections(true); setAccountVersion(v => v + 1); }} onDone={() => setAccountModal(null)} />
                </div>
              </div>
            </div>}
            {connection && <BranchCoverage info={branchInfo} branchId={connection.branchId ?? ""}
              phase={connection.phase} party={connection.party} onSwitch={id => setConnectionId(id)} />}
          </div>
        </section>
        <div className="access-card">
          <div className="access-card-head"><div><h2>Summary</h2><p>Quick check before sending.</p></div></div>
          <div className="booking-summary-list">
            <div><span>Patient</span><strong>{f.first_name || "Not added"}{f.last_name ? ` ${f.last_name}` : ""}</strong></div>
            <div><span>Contact</span><strong>{f.contact ? `+${f.country_code || "91"} ${f.contact}` : "Not added"}</strong></div>
            <div><span>Services</span><strong>{testCodes.length + packageCodes.length + unmappedTests.length + unmappedPackages.length || 0} selected</strong></div>
            <div><span>Phase</span><strong>{f.phase || connection?.phase || "booking"}</strong></div>
          </div>
          <div className="booking-summary-total">
            <small>Estimated total</small>
            <b>₹{selectedTotal}</b>
          </div>
          {missing.length > 0 && <div className="missing-box"><b>Ye fields abhi bharni hain:</b><ul>{missing.map(m => <li key={m}>{m}</li>)}</ul></div>}
        </div>
      </aside>
    </div>

    {toastOpen && result?.ok && <div className="top-toast" role="status">
      <CheckCircle2 size={18} />
      <div className="top-toast-text"><b>Booking created in Flabs</b><span>{result.leadId ? `Lead ID: ${result.leadId} · ` : ""}Integrator ID: {result.integratorID}</span></div>
      <button type="button" className="top-toast-close" aria-label="Close notification" onClick={() => setToastOpen(false)}><X size={16} /></button>
    </div>}
    {warnToast && missing.length > 0 && <div className="top-toast warn" role="alert">
      <X size={18} />
      <div className="top-toast-text"><b>Booking abhi send nahi hui</b><span>Ye fields bharein: {missing.join(", ")}</span></div>
      <button type="button" className="top-toast-close" aria-label="Close notification" onClick={() => setWarnToast(false)}><X size={16} /></button>
    </div>}
    {paid && <PayFirstPanel state={paid} onChange={setPaid} onClose={() => setPaid(null)} />}
    {error && <div className="access-message error"><X size={16} />{error}<Button className="h-auto" variant="ghost" onClick={() => setError("")}>Dismiss</Button></div>}
    {result?.ok && <div className="access-message success"><CheckCircle2 size={16} />{result.message}{result.leadId ? ` Lead ID: ${result.leadId}` : ""} · Integrator ID: {result.integratorID}
      {(result.unmappedTests?.length || result.unmappedPackages?.length) ? <> · Unmapped bheje: {[...(result.unmappedTests ?? []), ...(result.unmappedPackages ?? [])].join(", ")}</> : null}
    </div>}

    <div className="booking-actionbar">
      <div>
        <small>Estimated total</small>
        <b>₹{selectedTotal}</b>
      </div>
      <Button variant="default" disabled={busy} onClick={sendClick}><Send size={15} /> {busy ? "Sending…" : usePayFirst ? `Send payment link · ₹${amountDue}` : "Send to Flabs"}</Button>
    </div>
  </div>;
}

type PayFirstState = {
  id: string; status: "awaiting_payment" | "booking" | "booked" | "failed" | "cancelled"; account: string; amount: number; shortUrl: string; patient: string;
  paymentStatus: string; paymentMode: "sandbox" | "live" | string | null;
  result: { integratorID?: string; leadId?: string; phase?: string; duplicate?: boolean; message?: string } | null; error: string | null;
};

/** Tracks one pay-first booking: link to share, payment status, then the Flabs booking. Polls until done. */
function PayFirstPanel({ state, onChange, onClose }: { state: PayFirstState; onChange: (s: PayFirstState) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const done = state.status === "booked" || state.status === "cancelled";
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(`/api/flabs/bookings/pay-first/${encodeURIComponent(state.id)}${path}`, init);
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || "Could not update.");
    onChange(d.booking);
  };
  useEffect(() => {
    if (done) return;
    let n = 0;
    // Every 4 s read our status; every 4th time also ask Razorpay, in case the webhook did not arrive.
    const t = setInterval(() => { n++; void call(n % 4 === 0 ? "?check=1" : "").catch(() => undefined); }, 4000);
    return () => clearInterval(t);
  }, [state.id, done]);
  const act = async (fn: () => Promise<void>) => { setBusy(true); setNote(""); try { await fn(); } catch (e) { setNote(e instanceof Error ? e.message : "Failed."); } finally { setBusy(false); } };
  const post = (path: string, body: unknown = {}) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const paidNow = ["paid", "partially_refunded", "refunded"].includes(state.paymentStatus) || state.status === "booking" || state.status === "booked" || state.status === "failed";
  const step = state.status === "booked" ? 4 : paidNow ? 3 : 2;
  return <div className={`pay-first ${state.status}`}>
    <div className="pay-first-head">
      <div><b>Pay first, then book</b><small>{state.patient} · ₹{state.amount} · {state.account}{state.paymentMode === "sandbox" ? " · sandbox" : ""}</small></div>
      <button type="button" className="flabs-modal-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
    </div>
    <ol className="pay-steps">
      <li className="done">Payment link sent</li>
      <li className={step > 2 ? "done" : "on"}>{step > 2 ? `Paid ₹${state.amount}` : state.paymentStatus === "failed" ? "Payment failed: the patient can try again" : "Patient pays"}</li>
      <li className={step === 4 ? "done" : state.status === "failed" ? "bad" : step === 3 ? "on" : ""}>{state.status === "booking" ? "Creating in Flabs…" : state.status === "failed" ? "Flabs refused the booking" : "Booking created in Flabs"}</li>
    </ol>
    {state.status === "awaiting_payment" && <div className="pay-link">
      <input readOnly value={state.shortUrl} onFocus={e => e.target.select()} aria-label="Payment link" />
      <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard?.writeText(state.shortUrl); setNote("Link copied. Share it with the patient on WhatsApp or SMS."); }}>Copy link</Button>
      {state.shortUrl && <a className="pay-open" href={state.shortUrl} target="_blank" rel="noreferrer">Open</a>}
    </div>}
    {state.status === "awaiting_payment" && <div className="pay-actions">
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(() => call("?check=1"))}>Check payment now</Button>
      {state.paymentMode === "sandbox" && <>
        <Button variant="default" size="sm" disabled={busy} onClick={() => void act(() => post("/simulate", { outcome: "paid" }))}>Simulate: patient pays</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(() => post("/simulate", { outcome: "failed" }))}>Simulate: payment fails</Button>
      </>}
      <small>Waiting for Razorpay. This updates by itself; you can leave this page, the booking is still created when the patient pays.</small>
    </div>}
    {state.status === "booked" && state.result && <div className="access-message success"><CheckCircle2 size={16} />
      Paid and {state.result.duplicate ? "already in Flabs (duplicate)" : `${state.result.phase === "lead" ? "lead" : "booking"} created in Flabs`}. Integrator ID: {state.result.integratorID}{state.result.leadId ? ` · Lead ID: ${state.result.leadId}` : ""}</div>}
    {state.status === "failed" && <div className="access-message error"><X size={16} /><span>Payment received, but Flabs did not accept the booking: {state.error}</span>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(() => post("/retry"))}>Send to Flabs again</Button></div>}
    {note && <p className="pay-note">{note}</p>}
  </div>;
}

/** Case-insensitive match on name or code. Empty query shows everything. */
function filterByQuery<T extends { name: string; code: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(i => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q));
}

function RowList({ title, rows, setRows }: { title: string; rows: Row[]; setRows: (r: Row[]) => void }) {
  return <div className="rows-block">
    <div className="trace-subhead">{title}</div>
    {rows.map((r, i) => <div key={i} className="form-grid" style={{ marginBottom: 8 }}>
      <label className="field"><span>Name</span><input value={r.name} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></label>
      <label className="field"><span>Amount (₹)</span><input type="number" min="0" value={r.amount} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} /></label>
    </div>)}
    <Button variant="outline" size="sm" onClick={() => setRows([...rows, { name: "", amount: "0" }])}>+ Add row</Button>
  </div>;
}

/** Searchable branch dropdown: one login can hold dozens of labs. The account's own branch is marked. */
function BranchSelect({ branches, value, accountBranchId, onChange }: { branches: FlabsBranch[]; value: string; accountBranchId: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const chosen = branches.find(b => b.branchID === value);
  const needle = q.trim().toLowerCase();
  const shown = branches.filter(b => !needle || b.name.toLowerCase().includes(needle) || b.branchID.includes(needle) || b.address.toLowerCase().includes(needle));
  return <div className="branch-select">
    <button type="button" className="branch-select-btn" onClick={() => { setOpen(!open); setQ(""); }} aria-expanded={open}>
      <span><b>{chosen?.name ?? "Choose a branch"}</b>{chosen && <small>{chosen.branchID}{chosen.branchID === accountBranchId ? " · account's branch" : ""}</small>}</span>
      <ChevronDown size={15} />
    </button>
    {open && <div className="branch-select-pop">
      <input autoFocus placeholder={`Search ${branches.length} branches`} value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } if (e.key === "Enter" && shown[0]) { onChange(shown[0].branchID); setOpen(false); } }} />
      <ul>{shown.map(b => <li key={b.branchID}>
        <button type="button" className={b.branchID === value ? "on" : ""} onClick={() => { onChange(b.branchID); setOpen(false); }}>
          <b>{b.name}{b.branchID === accountBranchId && <em>account's branch</em>}</b>
          <small>{b.address || b.branchID}</small>
        </button>
      </li>)}
        {shown.length === 0 && <li className="muted">No branch matches "{q}".</li>}
      </ul>
    </div>}
  </div>;
}

/** Branch address and pincode coverage from Flabs (GET /client/labs), under the account picker. */
function BranchCoverage({ info, branchId, phase, party, onSwitch }: {
  info: BranchInfo | null; branchId: string; phase: "lead" | "booking"; party: { field: string; id: string } | null;
  onSwitch: (connectionId: string) => void;
}) {
  const [showPins, setShowPins] = useState(false);
  const b = info?.current ?? null;
  const p = info?.pincode ?? null;
  return <div className="branch-card">
    <div className="branch-card-top">
      <div className="branch-card-name">
        <small>Branch</small>
        <b>{b?.name ?? (info ? "Unknown branch" : "Loading…")}</b>
        <code title={branchId}>{branchId}</code>
      </div>
      <span className={`branch-phase ${phase}`}>{phase === "booking" ? "Booking" : "Lead"}</span>
    </div>
    {b && (b.address || b.contact || b.location) && <div className="branch-card-info">
      {b.address && <span><MapPin size={13} /> {b.address}</span>}
      {b.contact && <span><Phone size={13} /> {b.contact}</span>}
      {b.location && <a href={`https://www.google.com/maps?q=${b.location.lat},${b.location.lng}`} target="_blank" rel="noreferrer">Open on map</a>}
    </div>}
    <div className="branch-card-rows">
      <div><small>Party</small><span>{party ? <code>{party.field}: {party.id}</code> : "None (general lab)"}</span></div>
      <div><small>Home collection</small><span>{b && b.serviceablePincodes.length
        ? <button type="button" className="branch-link" onClick={() => setShowPins(!showPins)}>{b.serviceablePincodes.length} pincode{b.serviceablePincodes.length === 1 ? "" : "s"} · {showPins ? "hide" : "show"}</button>
        : <span className="muted">{b ? "No pincodes set in Flabs" : "—"}</span>}</span></div>
    </div>
    {showPins && b && <div className="branch-pins">{b.serviceablePincodes.map(x => <code key={x}>{x}</code>)}</div>}
    {info && !info.ok && <p className="branch-note muted">Could not load branch details from Flabs. {info.error}</p>}
    {info?.ok && !b && <p className="branch-note muted">This branch is not in Flabs' active branch list.</p>}
    {p && !p.servesCurrent && b && b.serviceablePincodes.length === 0 && p.serving.length === 0
      ? <p className="branch-note muted">Pincode {p.pincode} can't be checked until home-collection areas are set for this branch in Flabs (CRM → Settings → Areas).</p>
      : p && (p.servesCurrent
      ? <div className="branch-pin-status ok"><CheckCircle2 size={14} /> This branch collects from {p.pincode}.</div>
      : <div className="branch-pin-status warn">
          <AlertTriangle size={14} />
          <div>
            <b>This branch does not collect from {p.pincode}.</b>
            {p.serving.length === 0
              ? <span> No branch of this Flabs login serves it. You can still send it as a lab visit.</span>
              : <span> Served by {p.serving.map(x => x.name).join(", ")}.</span>}
            {p.accounts.length > 0 && <div className="branch-switch">{p.accounts.map(a =>
              <button key={a.id} type="button" onClick={() => onSwitch(a.id)}>Switch to {a.label} ({a.branchName})</button>)}</div>}
          </div>
        </div>)}
  </div>;
}

export type PickerItem ={ code: string; name: string; price: number; mapped: boolean; flabsCost?: number | null };

/**
 * Search-only picker: nothing is listed until you type. Matches appear below the box;
 * clicking one adds it, and each added item shows as a chip that can be removed.
 */
export function CatalogPicker({ label, placeholder, items, selected, onChange, describe, connectionId, kind, onMapped, creatable, corporateUser, corporateName, branchId }: {
  label: string; placeholder: string; items: PickerItem[]; selected: string[];
  onChange: (codes: string[]) => void; describe: (item: PickerItem) => string;
  connectionId?: string; kind?: "test" | "package"; onMapped?: () => void;
  /** The booking's corporate: Map shows that corporate's Flabs list and prices. */
  corporateUser?: string; corporateName?: string;
  /** Another branch of the login chosen in the form: its Flabs list is shown. */
  branchId?: string;
  /** Tests only: offer "create new test" when the search finds nothing. */
  creatable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [mapFor, setMapFor] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ code: "", name: "", price: "" });
  const [createError, setCreateError] = useState("");
  const [createBusy, setCreateBusy] = useState(false);

  const openCreate = () => {
    setDraft({ code: query.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 30), name: query.trim(), price: "" });
    setCreateError(""); setCreating(true);
  };
  const saveNewTest = async () => {
    setCreateBusy(true); setCreateError("");
    try {
      const body = { code: draft.code, name: draft.name.trim(), price: Number(draft.price || 0), active: true };
      const res = await fetch("/api/catalog/tests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create the test.");
      // The new test is chosen straight away; it is not mapped yet, so it goes to Flabs by name until mapped.
      onChange([...selected, draft.code]);
      setCreating(false); setQuery("");
      onMapped?.();
    } catch (e) { setCreateError(e instanceof Error ? e.message : "Could not create the test."); }
    finally { setCreateBusy(false); }
  };
  const codeOk = /^[A-Z0-9-]{2,30}$/.test(draft.code) && !items.some(i => i.code === draft.code);
  const formOk = codeOk && draft.name.trim().length >= 2 && Number(draft.price || 0) >= 0;
  const [flabsList, setFlabsList] = useState<FlabsCatalog | null>(null);
  useEffect(() => {
    setFlabsList(null);
    if (!connectionId) return;
    const qs = new URLSearchParams({ ...(corporateUser ? { corporateUser } : {}), ...(branchId ? { branchID: branchId } : {}) }).toString();
    void fetch(`/api/flabs/connections/${encodeURIComponent(connectionId)}/flabs-catalog${qs ? `?${qs}` : ""}`).then(r => r.json()).then(setFlabsList).catch(() => undefined);
  }, [connectionId, corporateUser, branchId]);
  const q = query.trim().toLowerCase();
  const exact = items.some(i => i.code.toLowerCase() === q || i.name.toLowerCase() === q);
  const matches = q
    ? items.filter(i => !selected.includes(i.code) && (i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q))).slice(0, 8)
    : [];
  const chosen = items.filter(i => selected.includes(i.code));

  return <div className="catalog-picker">
    <div className="trace-subhead">{label}</div>
    <input className="list-search" placeholder={placeholder} value={query} onChange={e => setQuery(e.target.value)} />
    {matches.length > 0 && <div className="catalog-picker-results">
      {matches.map(i => <div key={i.code} className="catalog-picker-row">
        <Button variant="ghost" className="h-auto catalog-picker-item" onClick={() => { onChange([...selected, i.code]); setQuery(""); }}>
          <span><b>{i.name}</b><small>{i.code}</small></span>
          <em>{describe(i)}</em>
        </Button>
        {connectionId && kind && <Button variant="outline" size="sm" onClick={() => setMapFor(mapFor === i.code ? null : i.code)}>
          {mapFor === i.code ? "Close" : i.mapped ? "Change" : "Map"}
        </Button>}
        {connectionId && kind && mapFor === i.code && <MapEditor kind={kind} connectionId={connectionId} item={i as MapItem} flabsList={flabsList}
          corporateUser={corporateUser} corporateName={corporateName} branchId={branchId}
          onDone={() => { setMapFor(null); onMapped?.(); }} />}
      </div>)}
    </div>}
    {q && matches.length === 0 && !creating && <p className="delivery-reason">No {label.toLowerCase()} match "{query}".</p>}
    {creatable && q && !exact && !creating && <button type="button" className="create-new-row" onClick={openCreate}>
      <b>+ Create new test</b> <span>"{query.trim()}" is added to the Healjour catalog and chosen</span>
    </button>}
    {creatable && creating && <div className="create-new-form">
      <div className="trace-subhead">New test</div>
      <div className="form-grid">
        <label className="field"><span>Code *</span><input value={draft.code} onChange={e => setDraft({ ...draft, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })} placeholder="e.g. CBC" />
          {draft.code && !codeOk && <small className="builder-problem">{items.some(i => i.code === draft.code) ? "This code already exists." : "2-30 capital letters, digits or -"}</small>}</label>
        <label className="field"><span>Name *</span><input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="field"><span>Price ₹</span><input inputMode="decimal" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} placeholder="0" /></label>
      </div>
      {createError && <div className="access-message error">{createError}</div>}
      <div className="builder-actions">
        <Button variant="default" size="sm" disabled={createBusy || !formOk} onClick={() => void saveNewTest()}>{createBusy ? "Saving…" : "Save and choose"}</Button>
        <Button variant="outline" size="sm" onClick={() => setCreating(false)}>Cancel</Button>
      </div>
    </div>}
    {chosen.length > 0 && <div className="catalog-chips">
      {chosen.map(i => <span key={i.code} className="catalog-chip">
        {i.name} <small>({i.code})</small>
        <Button className="h-auto" variant="ghost" aria-label={`Remove ${i.name}`} onClick={() => onChange(selected.filter(c => c !== i.code))}>×</Button>
      </span>)}
    </div>}
  </div>;
}
