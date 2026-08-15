import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { z } from "zod";

import { DecisionRuleError, planDecision } from "./decision-policy.js";
import type { LoanApplicationRecord, LoanApplicationView, RequestContext } from "./domain.js";

const t = initTRPC.context<RequestContext>().create({ transformer: superjson });

const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.session) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  return next({ ctx: { ...ctx, session: ctx.session } });
});

/** Only a session user whose role is exactly UNDERWRITER may record a decision. */
export const underwriterProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.session.user.role !== "UNDERWRITER") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only underwriters can record decisions" });
  }
  return next({ ctx });
});

export const decideLoanApplicationSchema = z.object({
  applicationId: z.string().min(1),
  decision: z.enum(["APPROVED", "CONFIRMED", "REJECTED"]),
  approvedAmountMinor: z.number().int().positive().optional(),
  reason: z.string().trim().min(1, "A reason is required"),
});

function toView(application: LoanApplicationRecord): LoanApplicationView {
  return {
    id: application.id,
    status: application.status,
    requestedAmountMinor: application.requestedAmountMinor,
    approvedAmountMinor: application.approvedAmountMinor,
    proposedByUserId: application.proposedByUserId,
    customer: {
      fullName: application.customer.fullName,
      lastName: application.customer.lastName,
      gender: application.customer.gender,
      taxId: application.customer.taxId,
      email: application.customer.email,
    },
  };
}

export const appRouter = t.router({
  loanApplications: t.router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const applications = await ctx.repository.listApplications();
      return applications.map(toView);
    }),

    delete: protectedProcedure
      .input(z.object({ applicationId: z.string().min(1) }))
      .mutation(async ({ ctx, input }) => {
        try {
          const application = await ctx.repository.deleteApplication(input.applicationId);
          return toView(application);
        } catch {
          throw new TRPCError({ code: "NOT_FOUND", message: "Application not found" });
        }
      }),

    getForReview: protectedProcedure
      .input(z.object({ applicationId: z.string().min(1) }))
      .query(async ({ ctx, input }) => {
        const application = await ctx.repository.findApplication(input.applicationId);
        if (!application) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Application not found" });
        }
        return toView(application);
      }),

    decide: underwriterProcedure
      .input(decideLoanApplicationSchema)
      .mutation(async ({ ctx, input }) => {
        const application = await ctx.repository.findApplication(input.applicationId);
        if (!application) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Application not found" });
        }

        let plan;
        try {
          plan = planDecision({
            action: input.decision,
            application,
            actor: ctx.session.user,
            approvedAmountMinor: input.approvedAmountMinor,
            reason: input.reason,
          });
        } catch (error) {
          if (error instanceof DecisionRuleError) {
            throw new TRPCError({ code: error.code, message: error.message });
          }
          throw error;
        }

        let result;
        try {
          result = await ctx.repository.applyDecision({
            applicationId: application.id,
            expectedStatus: plan.expectedStatus,
            newStatus: plan.newStatus,
            approvedAmountMinor: plan.approvedAmountMinor,
            proposedByUserId: plan.proposedByUserId,
            audit: {
              applicationId: application.id,
              actorId: ctx.session.user.id,
              previousStatus: plan.expectedStatus,
              newStatus: plan.newStatus,
              decisionType: plan.decisionType,
              approvedAmountMinor: plan.approvedAmountMinor,
              reason: input.reason,
            },
          });
        } catch (error) {
          ctx.logger.warn(
            { applicationId: application.id, error: error instanceof Error ? error.message : String(error) },
            "Loan decision write failed",
          );
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Could not record the decision. Please try again.",
          });
        }

        if (result.outcome === "conflict") {
          throw new TRPCError({
            code: "CONFLICT",
            message: "This application was already decided by someone else",
          });
        }

        try {
          await ctx.notifier.send({ applicationId: application.id, type: plan.notification });
        } catch (error) {
          ctx.logger.warn(
            {
              applicationId: application.id,
              notificationType: plan.notification,
              error: error instanceof Error ? error.message : String(error),
            },
            "Loan notification delivery failed",
          );
        }

        ctx.logger.info(
          {
            applicationId: application.id,
            actorId: ctx.session.user.id,
            fromStatus: plan.expectedStatus,
            toStatus: plan.newStatus,
            decisionType: plan.decisionType,
          },
          "Loan decision recorded",
        );

        return {
          applicationId: result.application.id,
          status: result.application.status,
          approvedAmountMinor: result.application.approvedAmountMinor,
        };
      }),
  }),
});

export type AppRouter = typeof appRouter;
