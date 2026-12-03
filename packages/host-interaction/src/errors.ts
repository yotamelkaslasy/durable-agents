/**
 * A decision id that is not pending on this host. The sentinel of a stale approval,
 * question, or plan-review card: the call names an id the broker does not own, so nothing
 * is resolved. Each resolver answers false for exactly this case; the host throws this one
 * error before any state changes, and the gateway maps it to `invalid/input`.
 */
export class UnknownDecisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnknownDecisionError";
  }
}
