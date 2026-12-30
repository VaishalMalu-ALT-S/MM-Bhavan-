"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { rpc, useLoad, dt } from "@/lib/api";
import { DataTable, FormDialog, Loading, Pill, Status, useApp } from "@/components/kit";
import { PageHeader } from "@/components/ui";

export default function Platform() {
  const { me, toast } = useApp(); const t = useLoad<any[]>(me.platform ? "platform.tenants" : null, {}, [me.platform]); const [dlg, setDlg] = useState(false);
  if (!me.platform) return <p className="t-small">This page is for the platform team only.</p>;
  if (!t.data) return <Loading error={t.error} retry={t.reload} />;
  const check = async (x: any) => { try { const r = await rpc("platform.support", { tenantId: x.id }); toast(`Access granted until ${dt(r.until)}. This view is logged.`); } catch (e: any) { toast(e.message, "err"); } };
  return (
    <>
      <PageHeader title="Platform" sub="Each tenant is a separate workspace with its own branches, staff, menu and branding." actions={<button className="btn btn-primary" onClick={() => setDlg(true)}><Plus size={15} />New tenant</button>} />
      <DataTable rows={t.data} empty="No tenants." cols={[{ key: "name", label: "Restaurant company", render: (x: any) => <div><div className="font-bold">{x.name}</div><div className="t-small">Restaurant code {x.slug}</div></div> }, { key: "plan", label: "Plan" }, { key: "status", label: "Status", render: (x: any) => <Status v={x.status} /> }, { key: "branches", label: "Branches", right: true }, { key: "users", label: "Users", right: true },
        { key: "support_access_until", label: "Support access", render: (x: any) => (x.support_access_until && new Date(x.support_access_until) > new Date() ? <Pill tone="warning">Until {dt(x.support_access_until)}</Pill> : "Not granted") },
        { key: "x", label: "", render: (x: any) => <button className="btn !py-1" disabled={!(x.support_access_until && new Date(x.support_access_until) > new Date())} onClick={() => check(x)}>Open for support</button> }]} />
      <p className="t-small mt-3">Platform staff cannot see a tenant's data unless the tenant grants time limited access. Each use is written to the audit log.</p>
      {dlg && <FormDialog wide title="New tenant" submit="Create tenant" initial={{ plan: "standard", ownerCode: "OWN1" }} onClose={() => setDlg(false)} fields={[{ key: "name", label: "Business name", required: true, half: true }, { key: "slug", label: "Restaurant code", required: true, half: true, pattern: /^[a-z0-9]{3,20}$/, patternMsg: "3 to 20 lowercase letters or digits", hint: "Used at sign in" }, { key: "appName", label: "App name shown to staff", half: true }, { key: "plan", label: "Plan", type: "select", half: true, options: [{ v: "standard", l: "Standard" }, { v: "pro", l: "Pro" }, { v: "enterprise", l: "Enterprise" }] },
        { key: "ownerName", label: "Owner name", required: true, half: true }, { key: "ownerEmail", label: "Owner email", required: true, half: true }, { key: "ownerCode", label: "Owner staff code", half: true }, { key: "ownerPassword", label: "Owner password", type: "password", required: true, half: true, hint: "10 or more characters with a digit. The owner changes it after first sign in." }]}
        onSubmit={async (v) => { await rpc("platform.createTenant", v); t.reload(); toast("Tenant created with the standard roles. The owner signs in with a password and a one time code."); }} />}
    </>
  );
}
