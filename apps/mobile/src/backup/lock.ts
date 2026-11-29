/** One backup / restore at a time (per JS runtime). */
let busy: string | null = null;

export class BusyError extends Error {
  constructor(what: string) {
    super(`Another backup task is running (${what}). Try again when it finishes.`);
    this.name = 'BusyError';
  }
}

export function currentTask(): string | null {
  return busy;
}

export async function exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (busy) throw new BusyError(busy);
  busy = name;
  try {
    return await fn();
  } finally {
    busy = null;
  }
}
