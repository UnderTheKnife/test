import type {
  AppLogger,
  ApplyDecisionInput,
  AuditRecordInput,
  DecisionWriteResult,
  LoanApplicationRecord,
  LoanRepository,
  RequestContext,
  SessionUser,
} from "../../src/domain.js";
import type { LoanNotification, LoanNotifier } from "../../src/notifier.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

const seededApplications: Record<string, LoanApplicationRecord> = {
  "app-pending": {
    id: "app-pending",
    status: "PENDING_REVIEW",
    requestedAmountMinor: 500_000,
    approvedAmountMinor: null,
    proposedByUserId: null,
    customer: {
      fullName: "Olena Kovalenko",
      lastName: "Kovalenko",
      gender: "FEMALE",
      taxId: "TAX-72419831",
      email: "olena@example.test",
      phone: "+380501234567",
      nationalId: "ID-72419831",
      monthlyIncomeMinor: 180_000,
    },
  },
  "app-at-threshold": {
    id: "app-at-threshold",
    status: "PENDING_REVIEW",
    requestedAmountMinor: 1_000_000,
    approvedAmountMinor: null,
    proposedByUserId: null,
    customer: {
      fullName: "Threshold Fixture",
      lastName: "Fixture",
      gender: "NON_BINARY",
      taxId: "TAX-THRESHOLD",
      email: "threshold@example.test",
      phone: "+380500000002",
      nationalId: "ID-THRESHOLD",
      monthlyIncomeMinor: 300_000,
    },
  },
  "app-high-value": {
    id: "app-high-value",
    status: "PENDING_REVIEW",
    requestedAmountMinor: 2_000_000,
    approvedAmountMinor: null,
    proposedByUserId: null,
    customer: {
      fullName: "High Value Fixture",
      lastName: "Fixture",
      gender: "MALE",
      taxId: "TAX-HIGH-VALUE",
      email: "high-value@example.test",
      phone: "+380500000003",
      nationalId: "ID-HIGH-VALUE",
      monthlyIncomeMinor: 600_000,
    },
  },
  "app-pending-confirmation": {
    id: "app-pending-confirmation",
    status: "PENDING_CONFIRMATION",
    requestedAmountMinor: 1_500_000,
    approvedAmountMinor: 1_500_000,
    proposedByUserId: "user-underwriter-1",
    customer: {
      fullName: "Pending Confirmation Fixture",
      lastName: "Fixture",
      gender: "FEMALE",
      taxId: "TAX-PENDING-CONFIRMATION",
      email: "pending-confirmation@example.test",
      phone: "+380500000004",
      nationalId: "ID-PENDING-CONFIRMATION",
      monthlyIncomeMinor: 450_000,
    },
  },
};

export class InMemoryLoanRepository implements LoanRepository {
  applications: Record<string, LoanApplicationRecord> = clone(seededApplications);
  audits: AuditRecordInput[] = [];
  /** When true, the next applyDecision call throws instead of writing. */
  failNextWrite = false;

  async findApplication(id: string): Promise<LoanApplicationRecord | null> {
    const application = this.applications[id];
    return application ? clone(application) : null;
  }

  async listApplications(): Promise<LoanApplicationRecord[]> {
    return Object.values(this.applications).map(clone);
  }

  async deleteApplication(id: string): Promise<LoanApplicationRecord> {
    const application = this.applications[id];
    if (!application) {
      throw new Error("Application not found");
    }
    delete this.applications[id];
    return clone(application);
  }

  async applyDecision(input: ApplyDecisionInput): Promise<DecisionWriteResult> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error("Injected write failure");
    }

    const application = this.applications[input.applicationId];
    if (!application || application.status !== input.expectedStatus) {
      return { outcome: "conflict" };
    }

    application.status = input.newStatus;
    application.approvedAmountMinor = input.approvedAmountMinor;
    application.proposedByUserId = input.proposedByUserId;
    this.audits.push(clone(input.audit));

    return { outcome: "applied", application: clone(application) };
  }
}

export class CapturingLogger implements AppLogger {
  events: Array<{ level: "info" | "warn"; context: Record<string, unknown>; message: string }> = [];

  info(context: Record<string, unknown>, message: string): void {
    this.events.push({ level: "info", context: clone(context), message });
  }

  warn(context: Record<string, unknown>, message: string): void {
    this.events.push({ level: "warn", context: clone(context), message });
  }
}

export class CapturingNotifier implements LoanNotifier {
  notifications: LoanNotification[] = [];
  /** When true, the next send() call throws instead of recording. */
  failNextSend = false;

  async send(notification: LoanNotification): Promise<void> {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("Injected notification failure");
    }
    this.notifications.push(clone(notification));
  }
}

export const underwriterOne: SessionUser = {
  id: "user-underwriter-1",
  name: "Ada Underwriter",
  role: "UNDERWRITER",
};

export const underwriterTwo: SessionUser = {
  id: "user-underwriter-2",
  name: "Grace Underwriter",
  role: "UNDERWRITER",
};

export const supportAgent: SessionUser = {
  id: "user-support-1",
  name: "Sam Support",
  role: "SUPPORT",
};

// Backwards-compatible alias used by earlier tests in this suite.
export const underwriter = underwriterOne;

export function createTestContext(
  repository = new InMemoryLoanRepository(),
  user: SessionUser = underwriterOne,
  logger = new CapturingLogger(),
  notifier = new CapturingNotifier(),
): RequestContext {
  return { repository, session: { user }, logger, notifier };
}

export function approvalInput(overrides: Record<string, unknown> = {}) {
  return {
    applicationId: "app-pending",
    decision: "APPROVED" as const,
    approvedAmountMinor: 400_000,
    reason: "Affordability checks passed",
    ...overrides,
  };
}
