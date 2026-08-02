import { run } from './main';

/**
 * The executable entry point.
 *
 * Kept separate from `main.ts` so the whole CLI can be driven from tests
 * without spawning a process or touching `process.exit`.
 *
 * The shebang is added by the bundler rather than written here: a shebang in
 * the source would survive into the output *and* be prepended again, producing
 * two — which is a syntax error on line two.
 */
run(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  });
