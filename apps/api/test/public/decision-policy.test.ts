import { describe, expect, it } from "vitest";

import { DecisionRuleError, planDecision } from "../../src/decision-policy.js";
import type { LoanApplicationRecord, SessionUser } from "../../src/domain.js";

const actor: SessionUser = { id: "user-underwriter-1", name: "Ada", role: "UNDERWRITER" };
const otherActor: SessionUser = { id: "user-underwriter-2", name: "Grace", role: "UNDERWRITER" };

function application(overrides: Partial<LoanApplicationRecord> = {}): LoanApplicationRecord {
  return {
    id: "app-1",
    status: "PENDING_REVIEW",
    requestedAmountMinor: 2_000_000,
    approvedAmountMinor: null,
    proposedByUserId: null,
    customer: {
      fullName: "Test Customer",
      lastName: "Customer",
      gender: "FEMALE",
      taxId: "TAX-1",
      email: "test@example.test",
      phone: "+380500000000",
      nationalId: "ID-1",
      monthlyIncomeMinor: 100_000,
    },
    ...overrides,
  };
}

describe("planDecision", () => {
  it("requires a non-empty reason before any other check", () => {
    expect(() =>
      planDecision({ action: "APPROVED", application: application(), actor, reason: "   " }),
    ).toThrow(DecisionRuleError);
  });

  it("finalizes an approval exactly at the threshold", () => {
    const plan = planDecision({
      action: "APPROVED",
      application: application(),
      actor,
      approvedAmountMinor: 1_000_000,
      reason: "ok",
    });
    expect(plan.newStatus).toBe("APPROVED");
    expect(plan.notification).toBe("APPROVED");
  });

  it("routes an approval one minor unit above the threshold to confirmation", () => {
    const plan = planDecision({
      action: "APPROVED",
      application: application(),
      actor,
      approvedAmountMinor: 1_000_001,
      reason: "ok",
    });
    expect(plan.newStatus).toBe("PENDING_CONFIRMATION");
    expect(plan.proposedByUserId).toBe(actor.id);
    expect(plan.notification).toBe("APPROVAL_PROPOSED");
  });

  it("lets the original approver reject their own high-value proposal", () => {
    const plan = planDecision({
      action: "REJECTED",
      application: application({
        status: "PENDING_CONFIRMATION",
        approvedAmountMinor: 1_500_000,
        proposedByUserId: actor.id,
      }),
      actor,
      reason: "Changed my mind",
    });
    expect(plan.newStatus).toBe("REJECTED");
    expect(plan.approvedAmountMinor).toBeNull();
  });

  it("blocks the proposer from confirming but allows a different underwriter", () => {
    const pending = application({
      status: "PENDING_CONFIRMATION",
      approvedAmountMinor: 1_500_000,
      proposedByUserId: actor.id,
    });

    expect(() =>
      planDecision({ action: "CONFIRMED", application: pending, actor, reason: "ok" }),
    ).toThrow(DecisionRuleError);

    const plan = planDecision({
      action: "CONFIRMED",
      application: pending,
      actor: otherActor,
      reason: "ok",
    });
    expect(plan.newStatus).toBe("APPROVED");
    expect(plan.approvedAmountMinor).toBe(1_500_000);
  });
});
