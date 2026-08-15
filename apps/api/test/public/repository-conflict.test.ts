import { describe, expect, it } from "vitest";

import { InMemoryLoanRepository } from "../support/in-memory-repository.js";

describe("LoanRepository.applyDecision optimistic concurrency", () => {
  it("applies the write when the expected status still matches", async () => {
    const repository = new InMemoryLoanRepository();

    const result = await repository.applyDecision({
      applicationId: "app-pending",
      expectedStatus: "PENDING_REVIEW",
      newStatus: "APPROVED",
      approvedAmountMinor: 400_000,
      proposedByUserId: null,
      audit: {
        applicationId: "app-pending",
        actorId: "user-underwriter-1",
        previousStatus: "PENDING_REVIEW",
        newStatus: "APPROVED",
        decisionType: "INITIAL_APPROVAL",
        approvedAmountMinor: 400_000,
        reason: "Affordability checks passed",
      },
    });

    expect(result.outcome).toBe("applied");
    expect(repository.audits).toHaveLength(1);
  });

  it("reports a conflict, and writes no audit row, when another decision already landed", async () => {
    const repository = new InMemoryLoanRepository();

    // Simulate a second decision that already moved the application on
    // between when a caller read it and when it tries to write — this is
    // exactly the race `applyDecision`'s status-predicated write closes in
    // production (there it's a single conditional `updateMany`; here the
    // in-memory double checks the same invariant explicitly).
    repository.applications["app-pending"].status = "REJECTED";

    const result = await repository.applyDecision({
      applicationId: "app-pending",
      expectedStatus: "PENDING_REVIEW",
      newStatus: "APPROVED",
      approvedAmountMinor: 400_000,
      proposedByUserId: null,
      audit: {
        applicationId: "app-pending",
        actorId: "user-underwriter-1",
        previousStatus: "PENDING_REVIEW",
        newStatus: "APPROVED",
        decisionType: "INITIAL_APPROVAL",
        approvedAmountMinor: 400_000,
        reason: "Affordability checks passed",
      },
    });

    expect(result).toEqual({ outcome: "conflict" });
    expect(repository.audits).toHaveLength(0);
    // The already-landed rejection must be untouched, not overwritten.
    expect(repository.applications["app-pending"].status).toBe("REJECTED");
  });
});
