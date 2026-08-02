import { main } from './main';

/**
 * Entry point for the MCP server.
 *
 * The transport is stdio, so nothing may be written to stdout that is not a
 * protocol message — every diagnostic in this app goes to stderr for that
 * reason.
 */
main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
