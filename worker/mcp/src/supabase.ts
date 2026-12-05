// PostgREST access, always as the mapped user.
//
// Every request carries that user's access token in Authorization, alongside the
// public anon key as apikey. There is no service-role path: the only credential
// this module can present belongs to a single `sub`, so RLS decides what it sees.
// The anon key adds nothing on its own — by itself it is role=anon.

export class SupabaseError extends Error {
  constructor(message: string, readonly status: number, readonly detail?: unknown) {
    super(message);
  }
}

export class UserClient {
  constructor(
    private readonly baseUrl: string,
    private readonly anonKey: string,
    private readonly userJWT: string
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const url = new URL(`/rest/v1/${path}`, this.baseUrl);

    // A relative path must not be able to redirect this at another host.
    if (url.origin !== new URL(this.baseUrl).origin) {
      throw new SupabaseError("refusing to call a host other than the configured project", 500);
    }

    const res = await fetch(url, {
      ...init,
      // The Workers runtime does not implement redirect:"error", so a redirect is
      // caught by status below. Following one would send the user's token to a
      // host that is not the configured project.
      redirect: "manual",
      headers: {
        // The gateway validates `apikey` as a project API key and rejects a user
        // token there ("Invalid API key"). The anon key is the right value: it is
        // public, ships in the browser bundle, and carries role=anon. Authorization
        // is what actually binds the request to the user, and RLS follows that.
        apikey: this.anonKey,
        Authorization: `Bearer ${this.userJWT}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

    if (res.status >= 300 && res.status < 400) {
      throw new SupabaseError("refusing to follow a redirect away from the project", 502);
    }

    const text = await res.text();
    const body = text ? safeJSON(text) : null;

    if (!res.ok) {
      // RLS denials surface as 401/403, or as an empty result on reads. Either way
      // they are reported, never swallowed.
      throw new SupabaseError(
        typeof body === "object" && body && "message" in body
          ? String((body as { message: unknown }).message)
          : `PostgREST ${res.status}`,
        res.status,
        body
      );
    }
    return body;
  }

  async insert<T = unknown>(table: string, row: Record<string, unknown>): Promise<T> {
    const rows = (await this.request(table, {
      method: "POST",
      body: JSON.stringify(row),
      headers: { Prefer: "return=representation" },
    })) as T[];
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new SupabaseError("insert returned no row (RLS refused it)", 403);
    }
    return rows[0];
  }

  /**
   * PATCH the rows a filter selects and return them. Zero rows back means the
   * filter matched nothing the caller may change (RLS hides it), which is
   * reported, never taken as success.
   */
  async update<T = unknown>(table: string, filter: string, patch: Record<string, unknown>): Promise<T[]> {
    if (!filter) throw new SupabaseError("refusing an update with no filter", 500);
    const rows = (await this.request(`${table}?${filter}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
      headers: { Prefer: "return=representation" },
    })) as T[];
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new SupabaseError("update changed no row (not found, or RLS refused it)", 403);
    }
    return rows;
  }

  async select<T = unknown>(table: string, query: string): Promise<T[]> {
    return (await this.request(`${table}?${query}`)) as T[];
  }

  async rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
    return (await this.request(`rpc/${fn}`, {
      method: "POST",
      body: JSON.stringify(args),
    })) as T;
  }

  /**
   * The caller's family, read through their own token.
   *
   * Resolved server-side on purpose: family_id is never accepted from a tool call,
   * so a request cannot aim a write at a family the user is not in. RLS would
   * refuse it anyway — this makes the refusal unnecessary rather than relied upon.
   */
  async familyId(userId: string): Promise<string> {
    // Filtered to this user's OWN membership rows, and de-duplicated by family.
    //
    // Both parts matter. An unfiltered `select=family_id` returns every member
    // row the caller can see, because RLS lets a member read the whole family's
    // membership — so a two-person household came back as two rows and the guard
    // below fired "belongs to more than one family" on a family count of one.
    // Fernando and Yenny were both locked out by it while the single-member E2E
    // fixture family passed, which is why no test caught it.
    //
    // userId comes from the connector token map, never from the request body, so
    // this narrows the query without letting a caller choose whose family to read.
    const rows = await this.select<{ family_id: string }>(
      "family_members",
      `select=family_id&user_id=eq.${encodeURIComponent(userId)}`
    );
    const families = [...new Set(rows.map((r) => r.family_id))];
    if (!families.length) throw new SupabaseError("this user belongs to no family", 403);
    if (families.length > 1) {
      // Refuse rather than guess. Picking the first would silently file a write
      // against whichever family happened to sort first, and the row is append-only.
      throw new SupabaseError(
        "this user belongs to more than one family; the connector cannot tell which one " +
          "a write is meant for. Split the connector token per family before using it.",
        409
      );
    }
    return families[0];
  }
}

function safeJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
