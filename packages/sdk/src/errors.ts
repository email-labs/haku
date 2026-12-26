/** Errors the Promise clients reject with. Callers check them with `instanceof`. */

import { Effect } from "effect";

import { requestTimeout } from "./management-transport";

/** A value the API refused, by where the request holds it, such as `["payload", "domain"]`. */
export type RequestIssue = {
  readonly path: readonly (string | number)[];
  readonly message: string;
};

/** The request was malformed or named a value the API refuses. `issues` names each such value. */
export class BadRequestError extends Error {
  override readonly name = "BadRequestError";
  readonly issues: readonly RequestIssue[];
  constructor(message: string, issues: readonly RequestIssue[] = []) {
    super(message);
    this.issues = issues;
  }
}

/** The API Key or session was missing or not accepted. */
export class UnauthorizedError extends Error {
  override readonly name = "UnauthorizedError";
}

/** The credentials are valid but do not allow the request, such as a change with a `read` key. */
export class ForbiddenError extends Error {
  override readonly name = "ForbiddenError";
}

/** The Instance limit is managed by the billing plan, so an administrator cannot change it. */
export class BillingManagedError extends Error {
  override readonly name = "BillingManagedError";
}

/** The resource does not exist, or the caller does not own it. */
export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
}

/** The request conflicts with an existing resource or the current state. */
export class ConflictError extends Error {
  override readonly name: string = "ConflictError";
  readonly existingId?: string;
  constructor(message: string, existingId?: string) {
    super(message);
    if (existingId !== undefined) {
      this.existingId = existingId;
    }
  }
}

/** The Domain was not deleted, because Mail Accounts have addresses on it. */
export class DomainHasMailAccountsError extends ConflictError {
  override readonly name = "DomainHasMailAccountsError";
}

/** The Domain was not deleted, because it is primary. Make another Domain primary first. */
export class DomainIsPrimaryError extends ConflictError {
  override readonly name = "DomainIsPrimaryError";
}

/** The Domain was not deleted, because it is its Instance's last. Delete the Instance instead. */
export class DomainIsLastError extends ConflictError {
  override readonly name = "DomainIsLastError";
}

/** The Instance was not deleted, because its Domains are not the expected ones. Read them again. */
export class InstanceDomainsChangedError extends ConflictError {
  override readonly name = "InstanceDomainsChangedError";
}

/** The Instance's deletion has started, so its resources cannot be added or changed. */
export class InstanceIsDeletingError extends ConflictError {
  override readonly name = "InstanceIsDeletingError";
}

/** The request was refused because there were too many like it. Try again later. */
export class TooManyRequestsError extends Error {
  override readonly name = "TooManyRequestsError";
}

/** The API could not be reached in time, or could not reach what it depends on. Retry later. */
export class UnavailableError extends Error {
  override readonly name = "UnavailableError";
}

/** The API failed, or answered with something the client cannot read. */
export class ServerError extends Error {
  override readonly name = "ServerError";
}

/** Failure tags understood at the SDK's Promise boundary. */
export type ClientFailure = {
  readonly _tag:
    | "BadRequestProblem"
    | "Unauthorized"
    | "Forbidden"
    | "BillingManaged"
    | "NotFound"
    | "Conflict"
    | "DomainHasMailAccounts"
    | "DomainIsPrimary"
    | "DomainIsLast"
    | "InstanceDomainsChanged"
    | "InstanceIsDeleting"
    | "TooManyRequests"
    | "Unavailable"
    | "TimeoutError"
    | "HttpClientError"
    | "ServerError"
    | "InternalServerErrorProblem"
    | "SchemaError";
  readonly detail?: unknown;
  readonly errors?: readonly RequestIssue[];
  readonly existingId?: unknown;
  readonly message?: unknown;
};

/** Turns the failure of an Effect operation into the error a Promise client rejects with. */
function rejection(failure: ClientFailure): Error {
  switch (failure._tag) {
    case "BadRequestProblem":
      return new BadRequestError("The request was refused as malformed", failure.errors);
    case "Unauthorized":
      return new UnauthorizedError("The credentials were missing or not accepted");
    case "Forbidden":
      return new ForbiddenError("The credentials do not allow this request");
    case "BillingManaged":
      return new BillingManagedError(
        typeof failure.message === "string" ? failure.message : "The limit is billing-managed",
      );
    case "NotFound":
      return new NotFoundError("The resource was not found");
    case "Conflict":
      return new ConflictError(
        typeof failure.detail === "string"
          ? failure.detail
          : "The request conflicts with the current state",
        typeof failure.existingId === "string" ? failure.existingId : undefined,
      );
    case "DomainHasMailAccounts":
      return new DomainHasMailAccountsError("The Domain has Mail Accounts. Delete them first");
    case "DomainIsPrimary":
      return new DomainIsPrimaryError(
        "The Domain is its Instance's Primary Domain. Make another Domain primary first",
      );
    case "DomainIsLast":
      return new DomainIsLastError(
        "The Domain is its Instance's last. Delete the Instance instead",
      );
    case "InstanceDomainsChanged":
      return new InstanceDomainsChangedError(
        "The Instance's Domains are not the expected ones. Read them again before deleting it",
      );
    case "InstanceIsDeleting":
      return new InstanceIsDeletingError("The Instance is being deleted");
    case "TooManyRequests":
      return new TooManyRequestsError("There were too many requests. Try again later");
    case "Unavailable":
      return new UnavailableError("The management API is unavailable");
    case "TimeoutError":
      return new UnavailableError("The management API did not answer in time");
    case "HttpClientError":
      return new UnavailableError("The management API could not be reached");
    case "SchemaError":
    case "ServerError":
    case "InternalServerErrorProblem":
      return new ServerError("The management API failed or answered unreadably");
  }
}

/** Runs an Effect operation as a Promise that rejects only with this module's errors. */
export function runAsPromise<A, E extends ClientFailure>(
  operation: Effect.Effect<A, E>,
): Promise<A> {
  return Effect.runPromise(
    operation.pipe(Effect.timeout(requestTimeout), Effect.mapError(rejection)),
  );
}
