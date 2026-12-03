import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { DATA_DIR_ENV, DATA_DIR_NAME } from "@durable-agents/contracts";

export function dataDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  cwd: string = process.cwd(),
): string {
  const override = env[DATA_DIR_ENV];
  if (typeof override === "string" && override.length > 0) {
    return isAbsolute(override) ? override : resolve(cwd, override);
  }
  return resolve(home, DATA_DIR_NAME);
}
