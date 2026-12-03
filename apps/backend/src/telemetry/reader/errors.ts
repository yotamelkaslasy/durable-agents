/** A telemetry.sqlite that cannot be read as one: missing, unreadable, or not this schema. */
export class TelemetryDatabaseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TelemetryDatabaseError";
  }
}
