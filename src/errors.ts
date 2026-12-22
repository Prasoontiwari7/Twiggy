/**
 * One error type for every business-rule failure. REST renders it as
 * { error, message } with `status`; MCP and Genie render it as a tool error.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, code = "invalid_input") => new AppError(400, code, message);
export const unauthorized = (message = "Missing or invalid bearer token.") =>
  new AppError(401, "unauthorized", message);
export const forbidden = (code: string, message: string) => new AppError(403, code, message);
export const notFound = (message: string, code = "not_found") => new AppError(404, code, message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const unprocessable = (code: string, message: string) => new AppError(422, code, message);

import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Express 4 does not catch rejected promises; this forwards them to the error handler. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };
