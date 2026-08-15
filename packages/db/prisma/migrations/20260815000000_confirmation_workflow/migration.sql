-- Additive migration only. Do not edit 20260809000000_init.
--
-- Adds the PENDING_CONFIRMATION status, tracks who proposed a high-value
-- approval (so they can be prevented from confirming it themselves), and
-- tags each audit row with the kind of decision it records so a proposal
-- and its later confirmation can be told apart even though both can leave
-- the application in an APPROVED-adjacent state.

-- New status value. Not referenced elsewhere in this migration, so it is
-- safe to add inside the same transaction Prisma wraps this file in.
ALTER TYPE "LoanApplicationStatus" ADD VALUE 'PENDING_CONFIRMATION';

-- Who proposed a pending high-value approval. Nullable: never set for
-- low-value approvals, rejections, or pre-existing rows.
ALTER TABLE "LoanApplication" ADD COLUMN "proposedByUserId" TEXT;

ALTER TABLE "LoanApplication"
  ADD CONSTRAINT "LoanApplication_proposedByUserId_fkey"
  FOREIGN KEY ("proposedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Distinguishes an initial approval, a confirmation of a prior proposal,
-- and a rejection, independent of the before/after status pair.
CREATE TYPE "LoanDecisionType" AS ENUM ('INITIAL_APPROVAL', 'CONFIRMATION', 'REJECTION');

ALTER TABLE "LoanDecisionAudit" ADD COLUMN "decisionType" "LoanDecisionType";

-- Backfill existing audit rows from the data already present: every
-- pre-existing decision was either a first-and-final approval or a
-- rejection, since PENDING_CONFIRMATION did not exist yet.
UPDATE "LoanDecisionAudit"
SET "decisionType" = CASE
  WHEN "newStatus" = 'APPROVED' THEN 'INITIAL_APPROVAL'::"LoanDecisionType"
  WHEN "newStatus" = 'REJECTED' THEN 'REJECTION'::"LoanDecisionType"
END
WHERE "decisionType" IS NULL;

ALTER TABLE "LoanDecisionAudit" ALTER COLUMN "decisionType" SET NOT NULL;

CREATE INDEX "LoanApplication_proposedByUserId_idx" ON "LoanApplication"("proposedByUserId");
