import type { AppLogger } from "./domain.js";
import type { LoanNotification, LoanNotifier } from "./notifier.js";

/**
 * Placeholder `LoanNotifier` for this exercise: logs the notification that
 * would be sent. Real transport (email/SMS/webhook/queue) is out of scope;
 * swap this implementation for one that calls that transport without
 * touching the router, since the router only depends on the `LoanNotifier`
 * interface.
 */
export class LoggingLoanNotifier implements LoanNotifier {
  constructor(private readonly logger: AppLogger) {}

  async send(notification: LoanNotification): Promise<void> {
    this.logger.info(
      { applicationId: notification.applicationId, notificationType: notification.type },
      "Loan notification dispatched",
    );
  }
}
