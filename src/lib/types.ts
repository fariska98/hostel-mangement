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
  expenseCategories: string[];
  employeeRoles: string[];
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
  defaultRent: Paise | null; // every bed, or the bottom beds when upperRent is set
  upperRent?: Paise | null; // top beds of double-deckers
  dayRent?: Paise | null; // price per day for stays of some days; upperDayRent for top beds
  upperDayRent?: Paise | null;
  active: boolean;
  notes: string;
}

/** Position in a double-decker; null or missing for an ordinary bed. */
export type BedDeck = "lower" | "upper";

export type BedStatus = "available" | "occupied" | "maintenance";

export interface Bed {
  id: string;
  floorId: string;
  roomId: string;
  label: string; // A, B, C ...
  code: string; // unique human id e.g. "101-A"
  deck?: BedDeck | null;
  status: BedStatus;
  active: boolean;
  residentId: string | null;
  allocationId: string | null;
}

export type ResidentStatus = "active" | "vacated" | "archived";

/** A stay taken for a fixed number of days, billed once instead of monthly. */
export interface StayTerm {
  startDate: string;
  days: number; // grows when the stay is extended
  endDate: string; // last day of the stay, inclusive
  amount: Paise; // total for the whole stay, including extensions
}

export interface CurrentStay {
  allocationId: string;
  bedId: string;
  roomId: string;
  floorId: string;
  bedCode: string;
  roomNumber: string;
  floorName: string;
  monthlyRent: Paise; // 0 for a fixed-day stay
  startDate: string;
  term?: StayTerm | null;
  /** When monthly rent began, if later than the admission date (a fixed-day stay changed to monthly). */
  monthlyFrom?: string | null;
  /** Rent agreed by hand for the month of joining, instead of the share worked out by days. */
  firstRent?: { month: string; amount: Paise } | null;
  /** Rent already billed for an earlier stay in the month this one began (left and came back). */
  earlierRent?: { month: string; amount: Paise } | null;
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
  term?: StayTerm | null;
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
  source: "ledger" | "payment" | "import" | "stay";
  days?: number | null; // days billed, when the person joined or left during the month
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

// ───────────────────────────── Self-registration ─────────────────────────────

/** The document ID is the secret part of the shared link; anyone who has it may read this and send a form. */
export interface RegistrationLink {
  id: string;
  active: boolean;
  hostelName: string;
  residentTypes: string[];
  idTypes: string[];
  createdAt?: Timestamp;
}

export interface Registration {
  id: string;
  token: string;
  fullName: string;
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
  stay: "room" | "dormitory";
  days: number | null; // null = monthly
  joinDate: string;
  notes: string;
  status: "new" | "accepted";
  residentId: string | null;
  handledAt: string | null;
  createdAt?: Timestamp;
}

// ───────────────────────────── Employees & expenses ─────────────────────────────

export interface Employee {
  id: string;
  name: string;
  role: string;
  phone: string;
  joinDate: string;
  leftDate: string | null;
  /** Oldest first. The salary of a month is the last entry effective on or before it. */
  salaries: { effectiveMonth: string; amount: Paise }[];
  notes: string;
  createdAt?: Timestamp;
}

export interface Expense {
  id: string;
  kind: "general" | "salary";
  category: string;
  description: string;
  amount: Paise;
  date: string;
  mode: string;
  paidTo: string;
  reference: string;
  employeeId: string | null;
  employeeName: string;
  salaryMonth: string | null; // the month a salary payment is for
  status: "valid" | "void";
  voidReason: string;
  voidedAt: string | null;
  createdAt?: Timestamp;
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
