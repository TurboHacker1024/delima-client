import { ServerUrlValidationError } from "../domain/server-url";
import type {
  MatrixGatewayErrorCode,
  MatrixGatewayErrorShape,
} from "./types";

export class MatrixGatewayError extends Error implements MatrixGatewayErrorShape {
  public readonly name: string = "MatrixGatewayError";

  public constructor(
    public readonly code: MatrixGatewayErrorCode,
    message: string,
    public readonly recoverable: boolean,
    public readonly httpStatus?: number,
    public readonly technicalCode?: string,
  ) {
    super(message);
  }

  public toJSON(): MatrixGatewayErrorShape {
    return {
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
      ...(this.httpStatus === undefined ? {} : { httpStatus: this.httpStatus }),
      ...(this.technicalCode === undefined
        ? {}
        : { technicalCode: this.technicalCode }),
    };
  }
}

export class MatrixSendError extends MatrixGatewayError {
  public override readonly name: string = "MatrixSendError";

  public constructor(
    public readonly transactionId: string,
    error: MatrixGatewayError,
  ) {
    super(
      error.code,
      error.message,
      error.recoverable,
      error.httpStatus,
      error.technicalCode,
    );
  }
}

interface ErrorFacts {
  readonly errcode?: string;
  readonly httpStatus?: number;
  readonly name?: string;
}

function errorFacts(value: unknown): ErrorFacts {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const nested =
    record.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : undefined;
  return {
    errcode: safeTechnicalCode(
      typeof record.errcode === "string"
        ? record.errcode
        : typeof nested?.errcode === "string"
          ? nested.errcode
          : undefined,
    ),
    httpStatus:
      typeof record.httpStatus === "number"
        ? record.httpStatus
        : typeof record.statusCode === "number"
          ? record.statusCode
          : typeof nested?.status === "number"
            ? nested.status
            : undefined,
    name: typeof record.name === "string" ? record.name : undefined,
  };
}

function safeTechnicalCode(value: string | undefined): string | undefined {
  return value && /^[A-Z][A-Z0-9_.-]{0,63}$/.test(value) ? value : undefined;
}

export function isExpiredSessionError(value: unknown): boolean {
  const { errcode, httpStatus } = errorFacts(value);
  return (
    errcode === "M_UNKNOWN_TOKEN" ||
    (httpStatus === 401 && errcode !== "M_MISSING_TOKEN")
  );
}

function isNetworkError(value: unknown, facts: ErrorFacts): boolean {
  return (
    value instanceof TypeError ||
    facts.name === "TypeError" ||
    facts.name === "ConnectionError" ||
    facts.name === "AbortError" ||
    facts.httpStatus === 0
  );
}

export function mapLoginError(value: unknown): MatrixGatewayError {
  if (value instanceof MatrixGatewayError) return value;
  if (value instanceof ServerUrlValidationError) {
    return new MatrixGatewayError("invalid-server", value.message, true);
  }
  const facts = errorFacts(value);
  const technicalCode = facts.errcode ?? (facts.httpStatus ? `HTTP_${facts.httpStatus}` : undefined);
  if (facts.errcode === "M_LIMIT_EXCEEDED" || facts.httpStatus === 429) {
    return new MatrixGatewayError(
      "rate-limited",
      "Too many sign-in attempts. Wait a moment and try again.",
      true,
      facts.httpStatus,
      technicalCode,
    );
  }
  if (facts.errcode === "M_FORBIDDEN" || facts.httpStatus === 401) {
    return new MatrixGatewayError(
      "invalid-credentials",
      "The account name or password was not accepted.",
      true,
      facts.httpStatus,
      technicalCode,
    );
  }
  if (facts.httpStatus === 404 || facts.httpStatus === 405 || facts.errcode === "M_UNRECOGNIZED") {
    return new MatrixGatewayError(
      "invalid-server",
      "This address did not expose Matrix sign-in. Check the homeserver address.",
      true,
      facts.httpStatus,
      technicalCode,
    );
  }
  if (isNetworkError(value, facts) || (facts.httpStatus ?? 0) >= 500) {
    return new MatrixGatewayError(
      "server-unavailable",
      "The server could not be reached. Check the address and your connection.",
      true,
      facts.httpStatus,
      technicalCode ?? "MATRIX_CONNECTION_FAILED",
    );
  }
  return new MatrixGatewayError(
    "unknown",
    "Sign in could not be completed. Try again.",
    true,
    facts.httpStatus,
    technicalCode ?? "MATRIX_LOGIN_FAILED",
  );
}

export function mapSessionError(value: unknown): MatrixGatewayError {
  if (value instanceof MatrixGatewayError) return value;
  const facts = errorFacts(value);
  if (facts.errcode === "M_MISSING_TOKEN") {
    return new MatrixGatewayError(
      "invalid-session",
      "The saved session is no longer valid. Sign in again.",
      false,
      facts.httpStatus,
      facts.errcode,
    );
  }
  if (isExpiredSessionError(value)) {
    return new MatrixGatewayError(
      "session-expired",
      "Your session has expired. Sign in again.",
      false,
      facts.httpStatus,
      facts.errcode,
    );
  }
  if (isNetworkError(value, facts) || (facts.httpStatus ?? 0) >= 500) {
    return new MatrixGatewayError(
      "server-unavailable",
      "The saved session could not be checked because the server is unavailable.",
      true,
      facts.httpStatus,
      facts.errcode,
    );
  }
  return new MatrixGatewayError(
    "invalid-session",
    "The saved session could not be restored. Sign in again.",
    false,
    facts.httpStatus,
    facts.errcode,
  );
}

export function mapOperationError(
  value: unknown,
  code: Extract<
    MatrixGatewayErrorCode,
    | "send-failed"
    | "history-failed"
    | "relation-failed"
    | "media-failed"
    | "directory-failed"
    | "room-create-failed"
    | "membership-failed"
    | "verification-failed"
    | "recovery-failed"
    | "receipt-failed"
    | "logout-failed"
    | "local-storage-failed"
    | "sync-failed"
  >,
): MatrixGatewayError {
  if (value instanceof MatrixGatewayError) return value;
  const facts = errorFacts(value);
  if (isExpiredSessionError(value)) return mapSessionError(value);

  const messages: Record<typeof code, string> = {
    "send-failed": "The message could not be sent. Try again.",
    "history-failed": "Older messages could not be loaded. Try again.",
    "relation-failed": "That message action could not be completed. Try again.",
    "media-failed": "The attachment could not be transferred. Try again.",
    "directory-failed": "People could not be searched right now. Try again.",
    "room-create-failed": "The conversation could not be created. Try again.",
    "membership-failed": "The invitation could not be updated. Try again.",
    "verification-failed": "Device verification could not be completed. Try again.",
    "recovery-failed": "Secure history could not be recovered. Try again.",
    "receipt-failed": "Your read position could not be updated. Try again.",
    "logout-failed": "The server could not complete sign out.",
    "local-storage-failed": "Saved conversation data could not be cleared.",
    "sync-failed": "Conversations could not be synchronized.",
  };
  return new MatrixGatewayError(
    code,
    messages[code],
    true,
    facts.httpStatus,
    facts.errcode,
  );
}
