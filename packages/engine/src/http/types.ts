export interface HttpRequest {
  method: string;
  /** Path without the query string, e.g. `/api/call/get_case`. */
  path: string;
  query: Record<string, string>;
  /** Lower-case keys. */
  headers: Record<string, string>;
  remoteAddress: string;
  bodyText?: string;
  /** Raw upload body already on disk (POST /api/upload). The adapter deletes it afterwards if it still exists. */
  bodyFilePath?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyText?: string;
  /** Stream this file as the body. */
  bodyFilePath?: string;
  /** Delete bodyFilePath after it has been sent (generated report files). */
  deleteFileAfter?: boolean;
}
