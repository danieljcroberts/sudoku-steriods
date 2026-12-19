import {
  type Difficulty,
  generatePuzzle,
  type Puzzle,
} from "../core/generator";

/** Generates a puzzle without blocking the caller (a Web Worker in the browser). */
export type GenerateFn = (
  difficulty: Difficulty,
  seed: number,
) => Promise<Puzzle>;

/** Message sent to the generator worker. */
export interface GenerateRequest {
  id: number;
  difficulty: Difficulty;
  seed: number;
}

/** The worker's reply: the puzzle for request `id`, or why it failed. */
export type GenerateResponse =
  ({ id: number } & Puzzle) | { id: number; error: string };

/** What the worker does with one request (pure, so it can be tested). */
export function handleGenerate(request: GenerateRequest): GenerateResponse {
  try {
    return {
      id: request.id,
      ...generatePuzzle(request.difficulty, request.seed),
    };
  } catch (e) {
    return {
      id: request.id,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** The parts of a Worker that `workerGenerator` uses. */
export interface WorkerLike {
  postMessage(message: GenerateRequest): void;
  addEventListener(
    type: "message",
    listener: (e: { data: GenerateResponse }) => void,
  ): void;
  addEventListener(type: "error", listener: (e: unknown) => void): void;
}

/**
 * A GenerateFn backed by one worker. Requests are answered in order (the
 * worker handles one at a time). If the worker fails to load or crashes,
 * every waiting request (and every later one) falls back to generating on
 * the main thread, so a new game still arrives. A request the generator
 * itself fails on is rejected.
 */
export function workerGenerator(worker: WorkerLike): GenerateFn {
  let nextId = 1;
  let broken = false;
  const waiting = new Map<
    number,
    {
      resolve: (p: Puzzle) => void;
      reject: (e: Error) => void;
      difficulty: Difficulty;
      seed: number;
    }
  >();

  worker.addEventListener("message", (e) => {
    const job = waiting.get(e.data.id);
    if (!job) return;
    waiting.delete(e.data.id);
    if ("error" in e.data) job.reject(new Error(e.data.error));
    else job.resolve(e.data);
  });
  worker.addEventListener("error", () => {
    broken = true;
    const jobs = [...waiting.values()];
    waiting.clear();
    for (const job of jobs) {
      try {
        job.resolve(generatePuzzle(job.difficulty, job.seed));
      } catch (err) {
        job.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });

  return (difficulty, seed) => {
    if (broken)
      return Promise.resolve().then(() => generatePuzzle(difficulty, seed));
    return new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject, difficulty, seed });
      worker.postMessage({ id, difficulty, seed });
    });
  };
}
