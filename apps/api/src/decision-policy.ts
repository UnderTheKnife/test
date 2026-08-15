import type {
  LoanApplicationRecord,
  LoanApplicationStatus,
  LoanDecisionAction,
  LoanDecisionType,
  SessionUser,
} from "./domain.js";
import type { LoanNotificationType } from "./notifier.js";

/** Approvals at or below this amount become final immediately. */
export const HIGH_VALUE_THRESHOLD_MINOR = 1_000_000;

export type DecisionRuleErrorCode = "BAD_REQUEST" | "FORBIDDEN" | "CONFLICT";

export class DecisionRuleError extends Error {
  readonly code: DecisionRuleErrorCode;

  constructor(code: DecisionRuleErrorCode, message: string) {
    super(message);
    this.name = "DecisionRuleError";
    this.code = code;
  }
}

export interface DecisionPlan {
  expectedStatus: LoanApplicationStatus;
  newStatus: LoanApplicationStatus;
  approvedAmountMinor: number | null;
  /** The value `proposedByUserId` should hold on the application after this write. */
  proposedByUserId: string | null;
  decisionType: LoanDecisionType;
  notification: LoanNotificationType;
}

export interface PlanDecisionParams {
  action: LoanDecisionAction;
  application: LoanApplicationRecord;
  actor: SessionUser;
  approvedAmountMinor?: number | undefined;
  reason: string;
}

/**
 * Validates and plans a single decision transition. Throws
 * {@link DecisionRuleError} for every business-rule violation; never touches
 * the database, so it is fully unit-testable.
 */
export function planDecision(params: PlanDecisionParams): DecisionPlan {
  const { action, application, actor, approvedAmountMinor, reason } = params;

  if (!reason.trim()) {
    throw new DecisionRuleError("BAD_REQUEST", "A reason is required");
  }

  if (action === "APPROVED") {
    if (application.status !== "PENDING_REVIEW") {
      throw new DecisionRuleError(
        "CONFLICT",
        "Only an application awaiting initial review can receive an initial approval",
      );
    }
    assertValidApprovedAmount(approvedAmountMinor, application.requestedAmountMinor);

    const isHighValue = approvedAmountMinor! > HIGH_VALUE_THRESHOLD_MINOR;

    return isHighValue
      ? {
          expectedStatus: "PENDING_REVIEW",
          newStatus: "PENDING_CONFIRMATION",
          approvedAmountMinor: approvedAmountMinor!,
          proposedByUserId: actor.id,
          decisionType: "INITIAL_APPROVAL",
          notification: "APPROVAL_PROPOSED",
        }
      : {
          expectedStatus: "PENDING_REVIEW",
          newStatus: "APPROVED",
          approvedAmountMinor: approvedAmountMinor!,
          proposedByUserId: null,
          decisionType: "INITIAL_APPROVAL",
          notification: "APPROVED",
        };
  }

  if (action === "CONFIRMED") {
    if (application.status !== "PENDING_CONFIRMATION") {
      throw new DecisionRuleError(
        "CONFLICT",
        "Only an application awaiting confirmation can be confirmed",
      );
    }
    if (approvedAmountMinor !== undefined) {
      throw new DecisionRuleError("BAD_REQUEST", "Confirmation cannot carry a new approval amount");
    }
    if (application.proposedByUserId === actor.id) {
      throw new DecisionRuleError(
        "FORBIDDEN",
        "The underwriter who proposed this approval cannot confirm it",
      );
    }

    return {
      expectedStatus: "PENDING_CONFIRMATION",
      newStatus: "APPROVED",
      // Confirmation preserves the proposed amount.
      approvedAmountMinor: application.approvedAmountMinor,
      proposedByUserId: null,
      decisionType: "CONFIRMATION",
      notification: "APPROVED",
    };
  }

  // action === "REJECTED"
  if (application.status !== "PENDING_REVIEW" && application.status !== "PENDING_CONFIRMATION") {
    throw new DecisionRuleError(
      "CONFLICT",
      "Only an application awaiting initial review or confirmation can be rejected",
    );
  }
  if (approvedAmountMinor !== undefined) {
    throw new DecisionRuleError("BAD_REQUEST", "Rejection cannot carry an approval amount");
  }

  return {
    expectedStatus: application.status,
    newStatus: "REJECTED",
    // Rejection clears any active approved amount without touching history.
    approvedAmountMinor: null,
    proposedByUserId: null,
    decisionType: "REJECTION",
    notification: "REJECTED",
  };
}

function assertValidApprovedAmount(
  approvedAmountMinor: number | undefined,
  requestedAmountMinor: number,
): asserts approvedAmountMinor is number {
  if (
    approvedAmountMinor === undefined ||
    !Number.isInteger(approvedAmountMinor) ||
    approvedAmountMinor <= 0 ||
    approvedAmountMinor > requestedAmountMinor
  ) {
    throw new DecisionRuleError(
      "BAD_REQUEST",
      "Approved amount must be a positive integer no greater than the requested amount",
    );
  }
}
