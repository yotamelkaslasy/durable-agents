import { cleanup } from "@testing-library/react";
import { afterEach } from "vite-plus/test";

afterEach(cleanup);

// jsdom installs no canvas backend. The first `getContext("2d")` call would log
// jsdom's "Not implemented" error and return null; PathLabel treats a null
// context as "cannot measure" and falls back to its character-width estimate,
// which is the behaviour the suite asserts. Stating that absence here keeps the
// unimplemented-API error out of the output without pretending a context exists.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
