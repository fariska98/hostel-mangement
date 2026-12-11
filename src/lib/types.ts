// All money values are stored as integer paise (₹1 = 100) to avoid floating-point errors.
// All calendar dates are stored as ISO "YYYY-MM-DD" strings and months as "YYYY-MM".
import type { Timestamp } from "firebase/firestore";

export type Paise = number;

export interface HostelSettings {
  name: string;
  address: string;
  phone: string;
  email: string;
  receiptPrefix: string;
  receiptFooter: string;
  roomCategories: string[];
  residentTypes: string[];
  paymentModes: string[];
  idTypes: string[];
  rentDueDay: number; // day of month after which unpaid rent is "overdue"
}

export interface Floor {
  id: string;
  name: string;
  order: number;
  active: boolean;
  notes: string;
}

export interface Room {
  id: string;
  floorId: string;
  number: string;
  category: string;
  capacity: number;
  defaultRent: Paise | null;
  active: boolean;
  notes: string;
}

export type BedStatus = "available" | "occupied" | "maintenance";

export interface Bed {
  id: string;
  floorId: string;
  roomId: string;
  label: string; // A, B, C ...
  code: string; // unique human id e.g. "101-A"
  status: BedStatus;
  active: boolean;
  residentId: string | null;
  allocationId: string | null;
}

export type ResidentStatus = "active" | "vacated" | "archived";

export interface CurrentStay {
  allocationId: string;
  bedId: string;
  roomId: string;
  floorId: string;
  bedCode: string;
  roomNumber: string;
  floorName: string;
  monthlyRent: Paise;
  startDate: string;
}

export interface DepositSummary {
  opening: Paise;
  received: Paise;
  adjusted: Paise;
  refunded: Paise;
  balance: Paise;
}

export interface ResidentDocument {
  id: string;
  name: string;
  path: string;
  contentType: string;
  size: number;
  uploadedAt: string;
}

export interface Resident {
  id: string;
  code: string;
  fullName: string;
  nameLower: string;
  phone: string;
  altPhone: string;
  type: string;
  occupation: string;
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  emergencyRelation: string;
  idType: string;
  idNumber: string;
  admissionDate: string;
  status: ResidentStatus;
  vacatedDate: string | null;
  vacateReason: string;
  expectedVacateDate: string | null;
  notes: string;
  photoPath: string | null;
  documents: ResidentDocument[];
  current: CurrentStay | null;
  deposit: DepositSummary;
  needsReview: boolean;
  reviewNotes: string[];
  legacyId?: string;
  importBatchId?: string | null;
  importRaw?: Record<string, string> | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RentChange {
  effectiveMonth: string;
  from: Paise;
  to: Paise;
  at: string;
  by: string;
}

export type AllocationStartReason = "admission" | "transfer" | "import";
export type AllocationEndReason = "transfer" | "vacate";

export interface Allocation {
  id: string;
  residentId: string;
  residentName: string;
  residentCode: string;
  bedId: string;
  roomId: string;
  floorId: string;
  bedCode: string;
  roomNumber: string;
  floorName: string;
  startDate: string;
  endDate: string | null;
  monthlyRent: Paise;
  status: "active" | "closed";
  startReason: AllocationStartReason;
  endReason: AllocationEndReason | null;
  endNote: string;
  rentChanges: RentChange[];
  createdAt?: Timestamp;
}

export type ChargeStatus = "due" | "partial" | "paid";

export interface ChargeAdjustment {
  from: Paise;
  to: Paise;
  reason: string;
  at: string;
  by: string;
}

export interface RentCharge {
  id: string; // `${residentId}_${month}`
  residentId: string;
  residentName: string;
  residentCode: string;
  month: string;
  amountDue: Paise;
  amountPaid: Paise;
  status: ChargeStatus;
  roomNumber: string;
  bedCode: string;
  floorId: string;
  notes: string;
  adjustments: ChargeAdjustment[];
  source: "ledger" | "payment" | "import";
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EditRecord {
  at: string;
  by: string;
  changes: Record<string, [unknown, unknown]>;
}

export type PaymentSource = "manual" | "import" | "deposit-adjustment";

export interface Payment {
  id: string;
  receiptNo: string;
  residentId: string;
  residentName: string;
  residentCode: string;
  roomNumber: string;
  bedCode: string;
  month: string;
  date: string;
  amount: Paise;
  mode: string;
  reference: string;
  remarks: string;
  source: PaymentSource;
  status: "valid" | "void";
  voidReason: string;
  voidedAt: string | null;
  linkedDepositTxnId: string | null;
  edits: EditRecord[];
  createdAt?: Timestamp;
}

export type DepositTxnType = "opening" | "received" | "adjusted" | "refunded";

export interface DepositTxn {
  id: string;
  residentId: string;
  residentName: string;
  residentCode: string;
  type: DepositTxnType;
  amount: Paise;
  date: string;
  mode: string;
  reference: string;
  remarks: string;
  receiptNo: string | null;
  status: "valid" | "void";
  voidReason: string;
  voidedAt: string | null;
  linkedPaymentId: string | null;
  source: "manual" | "import";
  createdAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  summary: string;
  details: Record<string, unknown> | null;
  by: string;
  at: Timestamp;
}

export interface ImportBatch {
  id: string;
  kind: "residents" | "payments";
  fileName: string;
  sheetName: string;
  createdAt?: Timestamp;
  by: string;
  reconciliation: Record<string, unknown>;
}
