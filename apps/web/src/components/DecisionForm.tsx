"use client";

import { useState, type FormEvent } from "react";

import { parseDecimalToMinorUnits } from "@/lib/money";

export type DecisionFormAction = "APPROVED" | "CONFIRMED" | "REJECTED";

export interface DecisionFormValue {
  decision: DecisionFormAction;
  approvedAmountMinor?: number;
  reason: string;
}

interface DecisionFormProps {
  requestedAmountMinor: number;
  /** Which action set to show. Defaults to the initial-review actions. */
  status?: "PENDING_REVIEW" | "PENDING_CONFIRMATION";
  /** True when the current user proposed this approval and so cannot confirm it. */
  disableConfirm?: boolean;
  disabled?: boolean;
  onSubmit(value: DecisionFormValue): Promise<void> | void;
}

export function DecisionForm({
  requestedAmountMinor,
  status = "PENDING_REVIEW",
  disableConfirm = false,
  disabled = false,
  onSubmit,
}: DecisionFormProps) {
  // Never default-select an action the current user isn't allowed to take:
  // if this underwriter proposed the pending high-value approval, "Confirm"
  // is disabled for them, so default to "Reject" instead of leaving a
  // disabled-but-checked radio that would submit a doomed CONFIRMED request.
  const initialDecision: DecisionFormAction =
    status === "PENDING_CONFIRMATION" ? (disableConfirm ? "REJECTED" : "CONFIRMED") : "APPROVED";
  const [decision, setDecision] = useState<DecisionFormAction>(initialDecision);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [reason, setReason] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requiresAmount = status === "PENDING_REVIEW" && decision === "APPROVED";
  const maxAmountDisplay = (requestedAmountMinor / 100).toFixed(2);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (requiresAmount) {
      const parsed = parseDecimalToMinorUnits(approvedAmount);
      if (parsed === null || parsed <= 0) {
        setAmountError("Enter an amount greater than 0, with at most two decimal places.");
        return;
      }
      if (parsed > requestedAmountMinor) {
        setAmountError(`Amount cannot exceed the requested ${maxAmountDisplay}.`);
        return;
      }
      setAmountError(null);

      setSubmitting(true);
      try {
        await onSubmit({ decision: "APPROVED", approvedAmountMinor: parsed, reason });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setAmountError(null);
    setSubmitting(true);
    try {
      await onSubmit({ decision, reason });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="decision-form" onSubmit={(event) => void handleSubmit(event)}>
      <fieldset disabled={disabled || submitting}>
        <legend>Decision</legend>

        {status === "PENDING_REVIEW" ? (
          <>
            <label className="radio-row">
              <input
                checked={decision === "APPROVED"}
                name="decision"
                onChange={() => setDecision("APPROVED")}
                type="radio"
                value="APPROVED"
              />
              Approve
            </label>
            <label className="radio-row">
              <input
                checked={decision === "REJECTED"}
                name="decision"
                onChange={() => setDecision("REJECTED")}
                type="radio"
                value="REJECTED"
              />
              Reject
            </label>
          </>
        ) : (
          <>
            <label className="radio-row">
              <input
                checked={decision === "CONFIRMED"}
                disabled={disableConfirm}
                name="decision"
                onChange={() => setDecision("CONFIRMED")}
                type="radio"
                value="CONFIRMED"
              />
              Confirm approval
            </label>
            <label className="radio-row">
              <input
                checked={decision === "REJECTED"}
                name="decision"
                onChange={() => setDecision("REJECTED")}
                type="radio"
                value="REJECTED"
              />
              Reject
            </label>
            {disableConfirm ? (
              <p className="notice" role="note">
                You proposed this approval, so you cannot confirm it yourself. Another
                underwriter must confirm, or you may reject it.
              </p>
            ) : null}
          </>
        )}

        {requiresAmount ? (
          <label>
            Approved amount
            <span className="input-affix">
              <span aria-hidden="true">€</span>
              <input
                aria-describedby={amountError ? "approved-amount-error" : undefined}
                aria-invalid={amountError ? true : undefined}
                inputMode="decimal"
                max={maxAmountDisplay}
                min="0.01"
                onChange={(event) => setApprovedAmount(event.target.value)}
                required
                step="0.01"
                type="number"
                value={approvedAmount}
              />
            </span>
            {amountError ? (
              <span className="error" id="approved-amount-error" role="alert">
                {amountError}
              </span>
            ) : null}
          </label>
        ) : null}

        <label>
          Reason
          <textarea
            minLength={1}
            onChange={(event) => setReason(event.target.value)}
            required
            rows={4}
            value={reason}
          />
        </label>

        <button className="primary-button" type="submit">
          {submitting ? "Saving…" : "Record decision"}
        </button>
      </fieldset>
    </form>
  );
}
