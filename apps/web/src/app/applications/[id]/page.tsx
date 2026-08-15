"use client";

import { useParams } from "next/navigation";
import { DecisionForm, type DecisionFormValue } from "@/components/DecisionForm";
import { trpc } from "@/lib/trpc";

import { Providers } from "../../providers";

function formatMoney(minor: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(minor / 100);
}

// Development stand-in for the signed-in underwriter. A real deployment
// would derive this from the authenticated session; the API independently
// re-derives and enforces identity from that session too, so this value is
// only used for the client-side "can't confirm your own proposal" hint.
const CURRENT_USER_ID = "user-underwriter-1";

function errorMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case "CONFLICT":
      return "Someone already recorded a decision on this application. Refresh to see the current status.";
    case "FORBIDDEN":
      return "You're not allowed to take this action on this application.";
    case "BAD_REQUEST":
      return fallback;
    case "UNAUTHORIZED":
      return "Your session has expired. Please sign in again.";
    default:
      return "Something went wrong recording this decision. Please try again.";
  }
}

function ApplicationReview() {
  const params = useParams<{ id: string }>();
  const applicationId = params.id;

  const application = trpc.loanApplications.getForReview.useQuery({ applicationId });
  const decide = trpc.loanApplications.decide.useMutation();

  if (application.isPending) {
    return <main className="shell">Loading application…</main>;
  }

  if (application.isError) {
    return (
      <main className="shell" role="alert">
        Could not load this application: {application.error.message}
      </main>
    );
  }

  const item = application.data;

  async function submit(value: DecisionFormValue) {
    const amount =
      value.approvedAmountMinor === undefined
        ? {}
        : { approvedAmountMinor: value.approvedAmountMinor };
    await decide.mutateAsync({
      applicationId,
      decision: value.decision,
      reason: value.reason,
      ...amount,
    });
    await application.refetch();
  }

  return (
    <main className="shell">
      <div className="eyebrow">Application {item.id}</div>
      <div className="title-row">
        <h1>{item.customer.fullName}</h1>
        <span className={`status status-${item.status.toLowerCase()}`}>
          {item.status.replaceAll("_", " ")}
        </span>
      </div>

      <section className="summary-card" aria-labelledby="application-summary">
        <h2 id="application-summary">Application summary</h2>
        <dl>
          <div>
            <dt>Requested</dt>
            <dd>{formatMoney(item.requestedAmountMinor)}</dd>
          </div>
          {item.status === "PENDING_CONFIRMATION" || item.status === "APPROVED" ? (
            <div>
              <dt>{item.status === "PENDING_CONFIRMATION" ? "Proposed" : "Approved"}</dt>
              <dd>
                {item.approvedAmountMinor === null ? "—" : formatMoney(item.approvedAmountMinor)}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>Email</dt>
            <dd>{item.customer.email}</dd>
          </div>
        </dl>
      </section>

      {item.status === "PENDING_REVIEW" || item.status === "PENDING_CONFIRMATION" ? (
        <section aria-labelledby="record-decision">
          <h2 id="record-decision">
            {item.status === "PENDING_CONFIRMATION" ? "Confirm or reject" : "Record a decision"}
          </h2>
          <DecisionForm
            disableConfirm={item.proposedByUserId === CURRENT_USER_ID}
            disabled={decide.isPending}
            onSubmit={submit}
            requestedAmountMinor={item.requestedAmountMinor}
            status={item.status}
          />
          {decide.isError ? (
            <p className="error" role="alert">
              {errorMessage(decide.error.data?.code, decide.error.message)}
            </p>
          ) : null}
        </section>
      ) : (
        <p className="notice">This application has already been processed.</p>
      )}
    </main>
  );
}

export default function ApplicationReviewPage() {
  return (
    <Providers>
      <ApplicationReview />
    </Providers>
  );
}
