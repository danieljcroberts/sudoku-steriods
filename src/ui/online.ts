import {
  type OnlineBoard,
  type Report,
  parseOnlineBoard,
  parseSubmitResult,
  parseTicket,
  scoresUrl,
  type Submission,
  type SubmitResult,
  type Ticket,
} from "../core/online-scores";

/** `fetch`, or a fake of it in tests. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export type SubmitOutcome =
  | { kind: "ok"; result: SubmitResult }
  /** The server refused it (don't try again). */
  | { kind: "rejected"; error: string }
  /** No answer (offline, server down): try again later. */
  | { kind: "offline" };

/**
 * Client for the online daily leaderboard on the live server (routes in
 * core/online-scores.ts). Never throws: failures come back as null or
 * "offline". Bodies are sent as text/plain so no CORS preflight is needed.
 */
export class OnlineScores {
  constructor(
    private base: string,
    private fetchFn: FetchFn,
  ) {}

  private async call(
    url: string,
    body?: unknown,
  ): Promise<{ status: number; data: unknown } | null> {
    try {
      const res = await this.fetchFn(
        url,
        body === undefined
          ? { method: "GET" }
          : {
              method: "POST",
              headers: { "Content-Type": "text/plain" },
              body: JSON.stringify(body),
            },
      );
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        // Not JSON: treated like no answer below.
      }
      return { status: res.status, data };
    } catch {
      return null;
    }
  }

  async ticket(day: string): Promise<Ticket | null> {
    const r = await this.call(scoresUrl(this.base, day, "/ticket"), {});
    return r?.status === 200 ? parseTicket(r.data) : null;
  }

  async submit(day: string, submission: Submission): Promise<SubmitOutcome> {
    const r = await this.call(scoresUrl(this.base, day), submission);
    if (!r || r.status >= 500) return { kind: "offline" };
    if (r.status === 200) {
      const result = parseSubmitResult(r.data);
      return result ? { kind: "ok", result } : { kind: "offline" };
    }
    const error = (r.data as { error?: unknown } | null)?.error;
    return {
      kind: "rejected",
      error: typeof error === "string" ? error : `Error ${r.status}`,
    };
  }

  /** Ask the server to forget `id`'s entry for `day`. True when it's gone. */
  async remove(day: string, id: string): Promise<boolean> {
    const r = await this.call(scoresUrl(this.base, day, "/delete"), { id });
    return r?.status === 200;
  }

  /**
   * Flag a name on `day`'s board. "ok" when counted, "gone" when the row
   * isn't on the board any more, "offline" when there was no answer.
   */
  async report(
    day: string,
    report: Report,
  ): Promise<"ok" | "gone" | "offline"> {
    const r = await this.call(scoresUrl(this.base, day, "/report"), report);
    if (!r || r.status >= 500) return "offline";
    return r.status === 200 ? "ok" : "gone";
  }

  async board(day: string, id: string): Promise<OnlineBoard | null> {
    const q = id ? `?id=${encodeURIComponent(id)}` : "";
    const r = await this.call(scoresUrl(this.base, day, q));
    return r?.status === 200 ? parseOnlineBoard(r.data) : null;
  }
}
