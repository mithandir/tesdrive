export type ErrorCode =
  | "unauthorized"
  | "not_connected"
  | "not_found"
  | "unsupported"
  | "upstream_error"
  | "busy"
  | "bad_request";
const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  not_connected: 409,
  not_found: 404,
  unsupported: 422,
  upstream_error: 502,
  busy: 429,
  bad_request: 400,
};
export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public status = STATUS[code],
  ) {
    super(message);
  }
}
