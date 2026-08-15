import { describe, expect, it } from "vitest";

import { appRouter } from "../../src/router.js";
import {
  approvalInput,
  CapturingNotifier,
  createTestContext,
  InMemoryLoanRepository,
  supportAgent,
  underwriterOne,
  underwriterTwo,
} from "../support/in-memory-repository.js";

describe("loan application public examples", () => {
  it("returns the seeded pending application for review", async () => {
    const caller = appRouter.createCaller(createTestContext());

    const result = await caller.loanApplications.getForReview({ applicationId: "app-pending" });

    expect(result).toMatchObject({
      id: "app-pending",
      status: "PENDING_REVIEW",
      requestedAmountMinor: 500_000,
      customer: { fullName: "Olena Kovalenko" },
    });
    expect(result.customer).not.toHaveProperty("nationalId");
  });

  it("approves an eligible application", async () => {
    const repository = new InMemoryLoanRepository();
    const caller = appRouter.createCaller(createTestContext(repository));

    const result = await caller.loanApplications.decide(approvalInput());

    expect(result).toMatchObject({
      applicationId: "app-pending",
      status: "APPROVED",
      approvedAmountMinor: 400_000,
    });
    expect(repository.audits).toHaveLength(1);
    expect(repository.audits[0]).toMatchObject({ decisionType: "INITIAL_APPROVAL" });
  });

  it("rejects an application without an approved amount", async () => {
    const repository = new InMemoryLoanRepository();
    const caller = appRouter.createCaller(createTestContext(repository));

    const result = await caller.loanApplications.decide({
      applicationId: "app-pending",
      decision: "REJECTED",
      reason: "The submitted income cannot be verified",
    });

    expect(result.status).toBe("REJECTED");
    expect(result.approvedAmountMinor).toBeNull();
  });

  it("rejects an obviously empty reason at the input boundary", async () => {
    const caller = appRouter.createCaller(createTestContext());

    await expect(
      caller.loanApplications.decide(approvalInput({ reason: "" })),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("authorization", () => {
  it("forbids a SUPPORT user from recording a decision", async () => {
    const caller = appRouter.createCaller(createTestContext(new InMemoryLoanRepository(), supportAgent));

    await expect(caller.loanApplications.decide(approvalInput())).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("requires an authenticated session for every procedure", async () => {
    const caller = appRouter.createCaller({
      repository: new InMemoryLoanRepository(),
      session: null,
      logger: { info() {}, warn() {} },
      notifier: new CapturingNotifier(),
    });

    await expect(
      caller.loanApplications.getForReview({ applicationId: "app-pending" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("approval amount validation", () => {
  it.each([
    ["zero", 0],
    ["negative", -100],
    ["fractional", 100.5],
    ["above the requested amount", 600_000],
  ])("rejects a %s approved amount", async (_label, approvedAmountMinor) => {
    const caller = appRouter.createCaller(createTestContext());

    await expect(
      caller.loanApplications.decide(approvalInput({ approvedAmountMinor })),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("high-value confirmation workflow", () => {
  it("keeps an approval at exactly the threshold final immediately", async () => {
    const repository = new InMemoryLoanRepository();
    const caller = appRouter.createCaller(createTestContext(repository));

    const result = await caller.loanApplications.decide({
      applicationId: "app-at-threshold",
      decision: "APPROVED",
      approvedAmountMinor: 1_000_000,
      reason: "Within delegated authority",
    });

    expect(result.status).toBe("APPROVED");
  });

  it("routes an approval above the threshold to PENDING_CONFIRMATION and records the proposer", async () => {
    const repository = new InMemoryLoanRepository();
    const notifier = new CapturingNotifier();
    const caller = appRouter.createCaller(createTestContext(repository, underwriterOne, undefined, notifier));

    const result = await caller.loanApplications.decide({
      applicationId: "app-high-value",
      decision: "APPROVED",
      approvedAmountMinor: 1_500_000,
      reason: "Strong affordability, needs sign-off",
    });

    expect(result.status).toBe("PENDING_CONFIRMATION");
    expect(result.approvedAmountMinor).toBe(1_500_000);
    expect(repository.applications["app-high-value"].proposedByUserId).toBe(underwriterOne.id);
    expect(notifier.notifications).toContainEqual({
      applicationId: "app-high-value",
      type: "APPROVAL_PROPOSED",
    });
  });

  it("allows a different underwriter to confirm and preserves the proposed amount", async () => {
    const repository = new InMemoryLoanRepository();
    const notifier = new CapturingNotifier();
    const caller = appRouter.createCaller(
      createTestContext(repository, underwriterTwo, undefined, notifier),
    );

    const result = await caller.loanApplications.decide({
      applicationId: "app-pending-confirmation",
      decision: "CONFIRMED",
      reason: "Independently reviewed, agree with the proposal",
    });

    expect(result).toMatchObject({ status: "APPROVED", approvedAmountMinor: 1_500_000 });
    expect(repository.applications["app-pending-confirmation"].proposedByUserId).toBeNull();
    expect(notifier.notifications).toContainEqual({
      applicationId: "app-pending-confirmation",
      type: "APPROVED",
    });
  });

  it("blocks the proposing underwriter from confirming their own proposal", async () => {
    const repository = new InMemoryLoanRepository();
    const caller = appRouter.createCaller(createTestContext(repository, underwriterOne));

    await expect(
      caller.loanApplications.decide({
        applicationId: "app-pending-confirmation",
        decision: "CONFIRMED",
        reason: "Trying to approve my own proposal",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects a confirmation that carries a new approval amount", async () => {
    const caller = appRouter.createCaller(createTestContext(new InMemoryLoanRepository(), underwriterTwo));

    await expect(
      caller.loanApplications.decide({
        applicationId: "app-pending-confirmation",
        decision: "CONFIRMED",
        approvedAmountMinor: 999_999,
        reason: "Trying to change the amount on confirm",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects an application awaiting confirmation, clearing the proposed amount", async () => {
    const repository = new InMemoryLoanRepository();
    const notifier = new CapturingNotifier();
    const caller = appRouter.createCaller(
      createTestContext(repository, underwriterTwo, undefined, notifier),
    );

    const result = await caller.loanApplications.decide({
      applicationId: "app-pending-confirmation",
      decision: "REJECTED",
      reason: "On reflection this does not meet policy",
    });

    expect(result).toMatchObject({ status: "REJECTED", approvedAmountMinor: null });
    expect(repository.applications["app-pending-confirmation"].proposedByUserId).toBeNull();
    expect(notifier.notifications).toContainEqual({
      applicationId: "app-pending-confirmation",
      type: "REJECTED",
    });
  });
});

describe("state transition guards", () => {
  it("refuses to confirm an application that is only awaiting initial review", async () => {
    const caller = appRouter.createCaller(createTestContext(new InMemoryLoanRepository(), underwriterTwo));

    await expect(
      caller.loanApplications.decide({
        applicationId: "app-pending",
        decision: "CONFIRMED",
        reason: "Not actually pending confirmation",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a second initial approval on an application already awaiting confirmation", async () => {
    const caller = appRouter.createCaller(createTestContext(new InMemoryLoanRepository(), underwriterTwo));

    await expect(
      caller.loanApplications.decide({
        applicationId: "app-pending-confirmation",
        decision: "APPROVED",
        approvedAmountMinor: 100_000,
        reason: "Should not be allowed",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses any decision on a terminal application", async () => {
    const repository = new InMemoryLoanRepository();
    repository.applications["app-pending"].status = "APPROVED";
    repository.applications["app-pending"].approvedAmountMinor = 400_000;
    const caller = appRouter.createCaller(createTestContext(repository));

    await expect(
      caller.loanApplications.decide({
        applicationId: "app-pending",
        decision: "REJECTED",
        reason: "Too late",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("error handling", () => {
  it("does not leak internal error details when the write fails unexpectedly", async () => {
    const repository = new InMemoryLoanRepository();
    repository.failNextWrite = true;
    const caller = appRouter.createCaller(createTestContext(repository));

    await expect(caller.loanApplications.decide(approvalInput())).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Could not record the decision. Please try again.",
    });
  });

  it("still returns success if notification delivery fails", async () => {
    const repository = new InMemoryLoanRepository();
    const notifier = new CapturingNotifier();
    notifier.failNextSend = true;
    const caller = appRouter.createCaller(createTestContext(repository, underwriterOne, undefined, notifier));

    const result = await caller.loanApplications.decide(approvalInput());

    expect(result.status).toBe("APPROVED");
  });
});
