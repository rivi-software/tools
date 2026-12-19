#!/usr/bin/env node
import { runNextCli } from "./next-run-cli.js";

/** `deploy-watch-next [assets dir]` (./next-run-cli.ts). */
process.exitCode = await runNextCli(
  process.argv.slice(2).filter((arg) => arg !== "--")
);
