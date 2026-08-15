# Initial review

## Critical issues

1. **Broken authorization check lets SUPPORT users record decisions.**
   `underwriterProcedure` tests `if (!ctx.session.user.role)`, i.e. "is a role
   present", not "is the role UNDERWRITER". Any authenticated SUPPORT user can
   call `decide`. This is the single highest-risk bug in the slice — it defeats
   the entire access-control requirement.

2. **No confirmation state machine exists.** The schema/domain only models
   `PENDING_REVIEW → APPROVED/REJECTED`. There is no `PENDING_CONFIRMATION`
   status, no threshold check, no record of who proposed a high-value approval,
   and no `confirm` action. This is most of the required business workflow and
   is simply missing.

3. **All errors are collapsed to a generic 500, including validation and auth
   errors.** The `try { ... } catch { throw INTERNAL_SERVER_ERROR }` wrapper in
   `decide` swallows the `TRPCError`s thrown just a few lines above it
   (`NOT_FOUND`, `CONFLICT`, `BAD_REQUEST`), so the client sees "Decision
   failed" for every error path, including its own invalid input.

4. **`loanApplications.delete` has no auth at all** — it uses `t.procedure`
   instead of `protectedProcedure`, so any caller, including an unauthenticated
   one, can permanently remove any application (and Prisma's default
   `onDelete: RESTRICT` for audits means this can also leak a raw DB error to
   the client). Not part of the required business workflow; I'll secure it
   like the rest of the router rather than build it out further.

5. **`approvedAmountMinor` is not validated for positivity**, only "integer
   and ≤ requested". `0` or a negative number currently passes
   `validateBusinessRules` and would be persisted as a valid approval.

6. **Check-then-act race on decisions.** `decide` reads the application, then
   later calls `updateApplication` unconditionally by id. Two concurrent
   requests against the same row (e.g. two underwriters approving at once, or
   a confirm racing a reject) can both pass validation and both write,
   silently corrupting the state machine and producing two audit rows for
   what should be one effective decision.

7. **No notifications are wired up.** `notifier.ts` defines the interface but
   nothing calls it. The business rules require `APPROVAL_PROPOSED`,
   `APPROVED`, and `REJECTED` notifications tied to specific transitions.

8. **Money handling in the UI uses floating point.**
   `Math.round(Number(approvedAmount) * 100)` is imprecise for some decimal
   inputs and silently produces `NaN` for non-numeric text rather than
   rejecting it client-side with a useful message.

## Non-critical improvements

1. Encode "positive safe integer" in the zod schema itself
   (`.int().positive()`) instead of only in a hand-rolled check, so malformed
   shapes get a uniform `BAD_REQUEST` at the boundary.
2. `ctx.logger.info` logs full `input`/`application`/`user` objects, including
   customer PII (tax id, national id, income) on every decision. Trim to
   identifiers and non-sensitive fields.
3. `LoanApplicationView` already narrows out `phone`/`nationalId`/
   `monthlyIncomeMinor` for the frontend — keep that discipline for any new
   fields I add.

## Implementation plan

1. Additive Prisma migration: add `PENDING_CONFIRMATION` to
   `LoanApplicationStatus`, a nullable `proposedByUserId` column (FK to
   `User`) on `LoanApplication`, and a `decisionType` column
   (`INITIAL_APPROVAL | CONFIRMATION | REJECTION`) on `LoanDecisionAudit` so
   the audit trail can distinguish a proposal from a confirmation even where
   both produce the same `newStatus`. `20260809000000_init` stays untouched.
2. Extend `domain.ts` types (status, decision input, audit input, repository
   interface) for the new state and actor-tracking fields.
3. Fix the role check; secure `delete`.
4. Rewrite `decide` as a single Prisma transaction: a conditional
   `updateMany` keyed on `id` **and current status**, so a second concurrent
   decision on the same application affects 0 rows and is reported as
   `CONFLICT` instead of silently overwriting, plus the audit insert, in the
   same transaction. Business validation (role, reason, amount, allowed
   transition, self-confirmation) happens before the transaction opens; the
   conditional update re-checks status to close the race.
5. Fold the threshold/self-confirmation/allowed-transition rules into a small
   pure function, unit-testable without a database.
6. Add a notify step after the transaction commits, mapped from the
   transition that just happened, calling the injected `LoanNotifier`.
   Failure to notify is logged and does not fail the request (the decision is
   already durable) — documented as best-effort, no outbox/retry yet.
7. Update the frontend: integer-cents parsing instead of float multiply,
   a distinct "Confirm" action when `PENDING_CONFIRMATION`, disable confirm
   for the user who proposed it (defense in depth — the server is the real
   enforcement), and surface `FORBIDDEN`/`BAD_REQUEST`/`CONFLICT` usefully.
8. Add/extend tests: role enforcement, threshold boundary, self-confirmation
   block, allowed-transition matrix, amount validation (zero/negative/
   fractional/over-limit), reject-clears-amount, terminal-state rejection,
   notifier invocation per transition, and a repository-level test proving
   the conditional update reports a conflict instead of double-applying.