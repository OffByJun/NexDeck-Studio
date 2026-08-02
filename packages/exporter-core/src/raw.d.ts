/**
 * Vite's `?raw` import, which returns a module's source text.
 *
 * Used to inline the animation evaluator into the exported player. Declared
 * here because it is a bundler feature rather than a TypeScript one.
 */
declare module '*?raw' {
  const source: string;
  export default source;
}
