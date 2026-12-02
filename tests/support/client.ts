import { AsyncLocalStorage } from "node:async_hooks";

type SetCookie = { name: string; value: string; options: Record<string, unknown> };

const storage = new AsyncLocalStorage<Client>();

export function currentClient(): Client {
  const client = storage.getStore();
  if (!client) throw new Error("Wrap the call in client.run().");
  return client;
}

let nextIp = 1;

/** One browser: its own cookies, headers and IP. Isolated, so clients can run in parallel. */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly setCookies: SetCookie[] = [];
  readonly headers = new Headers({ origin: "http://gym.test", "x-forwarded-for": `10.0.0.${nextIp++}` });

  readonly cookieStore = {
    get: (name: string) => {
      const value = this.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string, options: Record<string, unknown>) => {
      this.setCookies.push({ name, value, options });
      if (options.maxAge === 0) this.cookies.delete(name);
      else this.cookies.set(name, value);
    },
  };

  run<T>(work: () => Promise<T>): Promise<T> {
    return storage.run(this, work);
  }
}
