export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const badRequest = (code: string, details?: unknown) => new HttpError(400, code, code, details);
export const unauthorized = () => new HttpError(401, 'unauthorized');
export const notFound = () => new HttpError(404, 'not_found');
export const tooMany = (code = 'rate_limited') => new HttpError(429, code);
