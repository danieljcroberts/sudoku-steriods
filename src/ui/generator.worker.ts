// Web Worker that generates puzzles off the main thread (see generate.ts).
import { type GenerateRequest, handleGenerate } from "./generate";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<GenerateRequest>) => void) | null;
  postMessage(message: unknown): void;
};

scope.onmessage = (e) => scope.postMessage(handleGenerate(e.data));
