import type {
  LoanApplicationStatus as PrismaLoanApplicationStatus,
  LoanDecisionType as PrismaLoanDecisionType,
  PrismaClient,
} from "@loan-review/db";

import type {
  ApplyDecisionInput,
  DecisionWriteResult,
  LoanApplicationRecord,
  LoanApplicationStatus,
  LoanRepository,
} from "./domain.js";

function toRecord(application: {
  id: string;
  status: PrismaLoanApplicationStatus;
  requestedAmountMinor: number;
  approvedAmountMinor: number | null;
  proposedByUserId: string | null;
  customerFullName: string;
  customerLastName: string;
  customerGender: string;
  customerTaxId: string;
  customerEmail: string;
  customerPhone: string;
  customerNationalId: string;
  monthlyIncomeMinor: number;
}): LoanApplicationRecord {
  return {
    id: application.id,
    status: application.status as LoanApplicationStatus,
    requestedAmountMinor: application.requestedAmountMinor,
    approvedAmountMinor: application.approvedAmountMinor,
    proposedByUserId: application.proposedByUserId,
    customer: {
      fullName: application.customerFullName,
      lastName: application.customerLastName,
      gender: application.customerGender,
      taxId: application.customerTaxId,
      email: application.customerEmail,
      phone: application.customerPhone,
      nationalId: application.customerNationalId,
      monthlyIncomeMinor: application.monthlyIncomeMinor,
    },
  };
}

export class PrismaLoanRepository implements LoanRepository {
  constructor(private readonly client: PrismaClient) {}

  async findApplication(id: string): Promise<LoanApplicationRecord | null> {
    const application = await this.client.loanApplication.findUnique({ where: { id } });
    return application ? toRecord(application) : null;
  }

  async listApplications(): Promise<LoanApplicationRecord[]> {
    const applications = await this.client.loanApplication.findMany({
      orderBy: { createdAt: "desc" },
    });
    return applications.map(toRecord);
  }

  async deleteApplication(id: string): Promise<LoanApplicationRecord> {
    const application = await this.client.loanApplication.delete({ where: { id } });
    return toRecord(application);
  }

  /**
   * Performs the status transition and the audit insert as one atomic unit.
   * The `updateMany` predicate includes both `id` and `status`: under
   * PostgreSQL's default READ COMMITTED isolation, a concurrent transaction
   * that locked the same row first will cause this statement to wait, then
   * re-evaluate its WHERE clause against the post-commit row — so if the
   * status has already moved on, this update matches zero rows instead of
   * clobbering the other writer's result. That zero-row case is reported as
   * `"conflict"` rather than thrown, so the caller can turn it into a clean
   * client error.
   */
  async applyDecision(input: ApplyDecisionInput): Promise<DecisionWriteResult> {
    return this.client.$transaction(async (tx) => {
      const updateResult = await tx.loanApplication.updateMany({
        where: {
          id: input.applicationId,
          status: input.expectedStatus as PrismaLoanApplicationStatus,
        },
        data: {
          status: input.newStatus as PrismaLoanApplicationStatus,
          approvedAmountMinor: input.approvedAmountMinor,
          proposedByUserId: input.proposedByUserId,
        },
      });

      if (updateResult.count === 0) {
        return { outcome: "conflict" } as const;
      }

      await tx.loanDecisionAudit.create({
        data: {
          applicationId: input.audit.applicationId,
          actorId: input.audit.actorId,
          previousStatus: input.audit.previousStatus as PrismaLoanApplicationStatus,
          newStatus: input.audit.newStatus as PrismaLoanApplicationStatus,
          decisionType: input.audit.decisionType as PrismaLoanDecisionType,
          approvedAmountMinor: input.audit.approvedAmountMinor,
          reason: input.audit.reason,
        },
      });

      const application = await tx.loanApplication.findUniqueOrThrow({
        where: { id: input.applicationId },
      });

      return { outcome: "applied", application: toRecord(application) } as const;
    });
  }
}
