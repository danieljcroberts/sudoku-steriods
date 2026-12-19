import { describe, expect, it } from "vitest";
import { generatePuzzle } from "../core/generator";
import {
  type GenerateRequest,
  type GenerateResponse,
  handleGenerate,
  workerGenerator,
  type WorkerLike,
} from "./generate";

/** A worker that answers only when told to. */
class FakeWorker implements WorkerLike {
  sent: GenerateRequest[] = [];
  private onMessage: (e: { data: GenerateResponse }) => void = () => {};
  private onError: (e: unknown) => void = () => {};
  postMessage(message: GenerateRequest): void {
    this.sent.push(message);
  }
  addEventListener(type: "message" | "error", listener: never): void {
    if (type === "message") this.onMessage = listener;
    else this.onError = listener;
  }
  /** Run the oldest request the way the real worker does. */
  answer(): void {
    this.onMessage({ data: handleGenerate(this.sent.shift()!) });
  }
  reply(data: GenerateResponse): void {
    this.onMessage({ data });
  }
  crash(): void {
    this.onError(new Event("error"));
  }
}

describe("generate", () => {
  it("handles a request with the same puzzle as generatePuzzle", () => {
    expect(handleGenerate({ id: 3, difficulty: "easy", seed: 7 })).toEqual({
      id: 3,
      ...generatePuzzle("easy", 7),
    });
  });

  it("matches worker replies to requests", async () => {
    const worker = new FakeWorker();
    const generate = workerGenerator(worker);
    const a = generate("easy", 7);
    const b = generate("beginner", 8);
    expect(worker.sent.map((r) => r.id)).toEqual([1, 2]);
    // Replies for unknown ids are ignored.
    worker.reply({ id: 99, error: "stray" });
    worker.answer();
    worker.answer();
    expect((await a).puzzle).toEqual(generatePuzzle("easy", 7).puzzle);
    expect((await b).difficulty).toBe("beginner");
    expect((await b).seed).toBe(8);
  });

  it("rejects when the generator fails", async () => {
    const worker = new FakeWorker();
    const result = workerGenerator(worker)("easy", 7);
    worker.reply({ id: 1, error: "boom" });
    await expect(result).rejects.toThrow("boom");
  });

  it("falls back to the main thread when the worker dies", async () => {
    const worker = new FakeWorker();
    const generate = workerGenerator(worker);
    const waiting = generate("easy", 7);
    worker.crash();
    expect((await waiting).puzzle).toEqual(generatePuzzle("easy", 7).puzzle);
    const later = generate("easy", 8);
    expect(worker.sent).toHaveLength(1);
    expect((await later).seed).toBe(8);
  });
});
