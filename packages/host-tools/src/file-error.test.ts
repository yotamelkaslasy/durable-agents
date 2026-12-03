import assert from "node:assert/strict";
import { test } from "node:test";
import { defineTool } from "@earendil-works/pi-durable";
import { FileError } from "@earendil-works/pi-durable/env";
import { Type } from "typebox";

import {
  FS_ERROR_CODES,
  fileErrorOf,
  fileErrorResult,
  withFileErrorCodes,
  type FsErrorCode,
} from "./file-error.js";

const parameters = Type.Object({ path: Type.Optional(Type.String()) });

test("maps a chained FileError onto FsErrorCode and keeps a retry hint", () => {
  const cause = new FileError("permission_denied", "EACCES", "secret.ts");
  const thrown = new Error("Could not edit file: secret.ts. Error code: permission_denied.", {
    cause,
  });

  assert.equal(fileErrorOf(thrown), cause);
  assert.deepEqual(fileErrorResult(thrown, "secret.ts"), {
    output: [
      {
        type: "text",
        text: "Could not edit file: secret.ts. Error code: permission_denied. Permission was denied.",
      },
    ],
    isError: true,
    details: {
      code: "FS_PERMISSION_DENIED",
      path: "secret.ts",
      error:
        "Could not edit file: secret.ts. Error code: permission_denied. Permission was denied.",
    },
  });
});

test("the vocabulary is upstream's closed set", () => {
  const codes: readonly FsErrorCode[] = FS_ERROR_CODES;
  assert.equal(codes.includes("FS_NOT_FOUND"), true);
  assert.equal(codes.includes("FS_ABORTED"), true);
});

test("maps the Pi codes this host can actually catch", () => {
  const cases = [
    ["not_found", "FS_NOT_FOUND"],
    ["not_directory", "FS_NOT_DIRECTORY"],
    ["is_directory", "FS_NOT_REGULAR_FILE"],
    ["aborted", "FS_ABORTED"],
    ["unknown", "FS_IO_ERROR"],
  ] as const;
  for (const [pi, code] of cases) {
    const result = fileErrorResult(new FileError(pi, pi, "a.ts"), undefined);
    assert.equal((result?.details as { code?: string } | undefined)?.code, code);
    assert.equal((result?.details as { path?: string } | undefined)?.path, "a.ts");
  }
});

test("leaves a non-file throw for the harness", () => {
  assert.equal(fileErrorResult(new Error("Operation aborted"), "a.ts"), undefined);
});

test("the wrapper returns the coded result and rethrows anything else", async () => {
  const coded = withFileErrorCodes(
    defineTool({
      name: "read",
      description: "read",
      parameters,
      async execute() {
        throw new FileError("not_found", "missing", "gone.ts");
      },
    }),
  );
  const result = await coded.execute({ path: "gone.ts" }, {} as never, {} as never);
  assert.equal(result.isError, true);
  assert.equal((result.details as { code?: string }).code, "FS_NOT_FOUND");

  const plain = withFileErrorCodes(
    defineTool({
      name: "write",
      description: "write",
      parameters,
      async execute() {
        throw new Error("Operation aborted");
      },
    }),
  );
  await assert.rejects(
    () => plain.execute({ path: "a.ts" }, {} as never, {} as never),
    /Operation aborted/,
  );
});
