import type { CmsClient } from '../client';

export type Result = { data: unknown; error: unknown; count?: number | null };
export interface ChainCall { method: string; args: unknown[] }
export interface FromCall { table: string; chain: ChainCall[] }

export interface MockOptions {
  userId?: string | null;
  rpc?: (name: string, args: Record<string, unknown>) => Result | Promise<Result>;
  from?: (call: FromCall) => Result | Promise<Result>;
  upload?: (path: string, body: unknown, opts: unknown) => Result | Promise<Result>;
  remove?: (paths: string[]) => Result | Promise<Result>;
  invoke?: (name: string, opts: { body?: unknown }) => Result | Promise<Result>;
  signInWithPassword?: (creds: { email: string; password: string }) => Result | Promise<Result>;
  setSession?: (tokens: { access_token: string; refresh_token: string }) => Result | Promise<Result>;
  updateUser?: (attrs: Record<string, unknown>) => Result | Promise<Result>;
  /** email on the session user (default 'user@example.com'; null = phone-only account). */
  email?: string | null;
}

export function createMockClient(opts: MockOptions = {}) {
  const calls = {
    rpc: [] as { name: string; args: Record<string, unknown> }[],
    from: [] as FromCall[],
    upload: [] as { bucket: string; path: string; body: unknown; opts: unknown }[],
    remove: [] as { bucket: string; paths: string[] }[],
    invoke: [] as { name: string; opts: { body?: unknown } }[],
    signInWithPassword: [] as { email: string; password: string }[],
    setSession: [] as { access_token: string; refresh_token: string }[],
    updateUser: [] as Record<string, unknown>[],
  };
  const userId = opts.userId === undefined ? 'user-1' : opts.userId;
  const email = opts.email === undefined ? 'user@example.com' : opts.email;
  const session = userId ? { access_token: 'tok', refresh_token: 'ref', user: { id: userId, email: email ?? undefined } } : null;

  function builder(table: string) {
    const call: FromCall = { table, chain: [] };
    calls.from.push(call);
    const target = {} as Record<string | symbol, unknown>;
    const proxy: unknown = new Proxy(target, {
      get(_t, prop) {
        if (prop === 'then') {
          const p = Promise.resolve(opts.from ? opts.from(call) : { data: null, error: null });
          return p.then.bind(p);
        }
        return (...args: unknown[]) => {
          call.chain.push({ method: String(prop), args });
          return proxy;
        };
      },
    });
    return proxy;
  }

  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.rpc.push({ name, args });
      return opts.rpc ? opts.rpc(name, args) : { data: null, error: null };
    },
    from: (table: string) => builder(table),
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: unknown, o: unknown) => {
          calls.upload.push({ bucket, path, body, opts: o });
          return opts.upload ? opts.upload(path, body, o) : { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          calls.remove.push({ bucket, paths });
          return opts.remove ? opts.remove(paths) : { data: [], error: null };
        },
      }),
    },
    functions: {
      invoke: async (name: string, o: { body?: unknown }) => {
        calls.invoke.push({ name, opts: o });
        return opts.invoke ? opts.invoke(name, o) : { data: null, error: null };
      },
    },
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      signInWithPassword: async (creds: { email: string; password: string }) => {
        calls.signInWithPassword.push(creds);
        return opts.signInWithPassword ? opts.signInWithPassword(creds) : { data: { session: { access_token: 'e' } }, error: null };
      },
      setSession: async (t: { access_token: string; refresh_token: string }) => {
        calls.setSession.push(t);
        return opts.setSession ? opts.setSession(t) : { data: { session: { access_token: t.access_token } }, error: null };
      },
      updateUser: async (attrs: Record<string, unknown>) => {
        calls.updateUser.push(attrs);
        return opts.updateUser ? opts.updateUser(attrs) : { data: { user: { id: userId } }, error: null };
      },
      signOut: async () => ({ error: null }),
    },
  };
  return { client: client as unknown as CmsClient, calls };
}
