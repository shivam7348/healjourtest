"use client";

import dynamic from "next/dynamic";

// The app reads browser-only state (window, clipboard), so it renders in the browser only.
// "/" is the one sign-in for everyone: Healjour admins get the admin app, partner labs get the Lab Portal.
// /admin (admins only) and /superadmin still work.
const AuthGate = dynamic(() => import("../portal/AuthGate"), { ssr: false });

export default function Home() {
  return <AuthGate area="any" />;
}
