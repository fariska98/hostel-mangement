"use client";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, NativeSelect } from "./common";
import { useStore } from "@/lib/store";
import type { ResidentInput } from "@/lib/services/residents";
import type { Resident } from "@/lib/types";
import { todayISO } from "@/lib/dates";

export function emptyResidentInput(types: string[]): ResidentInput {
  return {
    fullName: "", phone: "", altPhone: "", type: types[0] ?? "", occupation: "", address: "", emergencyName: "",
    emergencyPhone: "", emergencyRelation: "", idType: "", idNumber: "", admissionDate: todayISO(), notes: "", expectedVacateDate: null,
  };
}

export function residentToInput(r: Resident): ResidentInput {
  return {
    fullName: r.fullName, phone: r.phone, altPhone: r.altPhone, type: r.type, occupation: r.occupation, address: r.address,
    emergencyName: r.emergencyName, emergencyPhone: r.emergencyPhone, emergencyRelation: r.emergencyRelation, idType: r.idType,
    idNumber: r.idNumber, admissionDate: r.admissionDate, notes: r.notes, expectedVacateDate: r.expectedVacateDate,
  };
}

export function ResidentFields({ value, onChange, hideAdmission }: { value: ResidentInput; onChange: (v: ResidentInput) => void; hideAdmission?: boolean }) {
  const { settings } = useStore(["settings"]);
  const set = <K extends keyof ResidentInput>(k: K) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const types = value.type && !settings.residentTypes.includes(value.type) ? [...settings.residentTypes, value.type] : settings.residentTypes;
  const ids = value.idType && !settings.idTypes.includes(value.idType) ? [...settings.idTypes, value.idType] : settings.idTypes;
  return (
    <div className="grid gap-5">
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Personal details</legend>
        <Field label="Full name" required className="sm:col-span-2"><Input value={value.fullName} onChange={set("fullName")} required autoFocus /></Field>
        <Field label="Phone number" required><Input type="tel" inputMode="tel" value={value.phone} onChange={set("phone")} required /></Field>
        <Field label="Alternate contact"><Input type="tel" inputMode="tel" value={value.altPhone} onChange={set("altPhone")} /></Field>
        <Field label="Resident type" required>
          <NativeSelect value={value.type} onChange={set("type")}>
            {types.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Occupation / institution"><Input value={value.occupation} onChange={set("occupation")} placeholder="College, company…" /></Field>
        <Field label="Address" className="sm:col-span-2"><Textarea rows={2} value={value.address} onChange={set("address")} /></Field>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-medium">Emergency contact</legend>
        <Field label="Name"><Input value={value.emergencyName} onChange={set("emergencyName")} /></Field>
        <Field label="Phone"><Input type="tel" inputMode="tel" value={value.emergencyPhone} onChange={set("emergencyPhone")} /></Field>
        <Field label="Relation"><Input value={value.emergencyRelation} onChange={set("emergencyRelation")} placeholder="Father, spouse…" /></Field>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Identity &amp; stay</legend>
        <Field label="ID type">
          <NativeSelect value={value.idType} onChange={set("idType")}>
            <option value="">—</option>
            {ids.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
        </Field>
        <Field label="ID number" hint="Visible to the administrator only"><Input value={value.idNumber} onChange={set("idNumber")} autoComplete="off" /></Field>
        {!hideAdmission && (
          <Field label="Admission date"><Input type="date" value={value.admissionDate} onChange={set("admissionDate")} /></Field>
        )}
        <Field label="Notes" className="sm:col-span-2" hint="Shown in the rent ledger. For example, who pays the rent and the number to call."><Textarea rows={2} value={value.notes} onChange={set("notes")} /></Field>
      </fieldset>
    </div>
  );
}
