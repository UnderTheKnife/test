import type { LoanNotifier } from "./notifier.js";

export type UserRole = "UNDERWRITER" | "SUPPORT";

export type LoanApplicationStatus =
  | "PENDING_REVIEW"
  | "PENDING_CONFIRMATION"
  | "APPROVED"
  | "REJECTED";

/** The action an underwriter is requesting. */
export type LoanDecisionAction = "APPROVED" | "CONFIRMED" | "REJECTED";

/** How an effective decision is classified in the audit trail. */
export type LoanDecisionType = "INITIAL_APPROVAL" | "CONFIRMATION" | "REJECTION";

export interface SessionUser {
  id: string;
  name: string;
  role: UserRole;
}

export interface LoanApplicationRecord {
  id: string;
  status: LoanApplicationStatus;
  requestedAmountMinor: number;
  approvedAmountMinor: number | null;
  proposedByUserId: string | null;
  customer: {
    fullName: string;
    lastName: string;
    gender: string;
    taxId: string;
    email: string;
    phone: string;
    nationalId: string;
    monthlyIncomeMinor: number;
  };
}

export interface LoanApplicationView {
  id: string;
  status: LoanApplicationStatus;
  requestedAmountMinor: number;
  approvedAmountMinor: number | null;
  proposedByUserId: string | null;
  customer: {
    fullName: string;
    lastName: string;
    gender: string;
    taxId: string;
    email: string;
  };
}

export interface AuditRecordInput {
  applicationId: string;
  actorId: string;
  previousStatus: LoanApplicationStatus;
  newStatus: LoanApplicationStatus;
  decisionType: LoanDecisionType;
  approvedAmountMinor: number | null;
  reason: string;
}

/**
 * Result of attempting a conditional decision write. `"conflict"` means the
 * application was no longer in the status the caller expected (it was
 * already decided, confirmed, or rejected by someone else) — the caller
 * should surface this as a client error rather than retry blindly.
 */
export type DecisionWriteResult =
  | { outcome: "applied"; application: LoanApplicationRecord }
  | { outcome: "conflict" };

export interface ApplyDecisionInput {
  applicationId: string;
  expectedStatus: LoanApplicationStatus;
  newStatus: LoanApplicationStatus;
  approvedAmountMinor: number | null;
  proposedByUserId: string | null;
  audit: AuditRecordInput;
}

export interface LoanRepository {
  findApplication(id: string): Promise<LoanApplicationRecord | null>;
  listApplications(): Promise<LoanApplicationRecord[]>;
  deleteApplication(id: string): Promise<LoanApplicationRecord>;
  /**
   * Atomically transitions an application from `expectedStatus` to
   * `newStatus` and records the audit row in the same unit of work. Returns
   * `{ outcome: "conflict" }` instead of throwing when the application was
   * not in `expectedStatus` at write time, so a concurrent decision never
   * silently overwrites another.
   */
  applyDecision(input: ApplyDecisionInput): Promise<DecisionWriteResult>;
}

export interface AppLogger {
  info(context: Record<string, unknown>, message: string): void;
  warn(context: Record<string, unknown>, message: string): void;
}

export interface RequestContext {
  repository: LoanRepository;
  session: { user: SessionUser } | null;
  logger: AppLogger;
  notifier: LoanNotifier;
}
