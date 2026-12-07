// Referral doctors and hospitals of a Flabs branch (GET /client/crm/doctors, /client/crm/hospitals).
// Lists can hold thousands of entries, so each account's lists are cached for 10 minutes and searched on our side.

import { listDoctors, listHospitals, type FlabsConfig } from "./client.js";

export type FlabsReferralItem = { id: string; name: string };
export type FlabsReferrals = {
  doctors: FlabsReferralItem[];
  hospitals: FlabsReferralItem[];
  doctorsError?: string;
  hospitalsError?: string;
  fetchedAt: string;
};

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; data: FlabsReferrals }>();

const message = (e: unknown, what: string) => (e instanceof Error ? e.message : `Flabs did not return ${what}.`);

/** Both lists for an account. A list that fails comes back empty with its error; the other still loads. */
export async function getFlabsReferrals(config: FlabsConfig, opts: { fresh?: boolean } = {}): Promise<FlabsReferrals> {
  const key = `${config.id}|${config.branchId ?? ""}`; // per branch: one login can serve many branches
  const hit = cache.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < TTL_MS) return hit.data;
  if (!config.branchId) {
    const error = "This account has no branch set, so Flabs doctors and hospitals cannot be listed.";
    return { doctors: [], hospitals: [], doctorsError: error, hospitalsError: error, fetchedAt: new Date().toISOString() };
  }
  const [doctors, hospitals] = await Promise.allSettled([listDoctors(config, config.branchId), listHospitals(config, config.branchId)]);
  const data: FlabsReferrals = {
    doctors: doctors.status === "fulfilled" ? doctors.value : [],
    hospitals: hospitals.status === "fulfilled" ? hospitals.value : [],
    doctorsError: doctors.status === "rejected" ? message(doctors.reason, "doctors") : undefined,
    hospitalsError: hospitals.status === "rejected" ? message(hospitals.reason, "hospitals") : undefined,
    fetchedAt: new Date().toISOString()
  };
  // Cache only when at least one list loaded, so a passing outage is retried on the next call.
  if (!data.doctorsError || !data.hospitalsError) cache.set(key, { at: Date.now(), data });
  return data;
}

/** Flabs IDs that are allowed as doctor/hospital: the live Flabs lists (cached). Empty sets when Flabs did not answer. */
export async function flabsReferralIds(config: FlabsConfig) {
  try {
    const r = await getFlabsReferrals(config);
    return { doctors: new Set(r.doctors.map(d => d.id)), hospitals: new Set(r.hospitals.map(h => h.id)) };
  } catch {
    return { doctors: new Set<string>(), hospitals: new Set<string>() };
  }
}
