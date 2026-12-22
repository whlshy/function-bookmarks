import * as fc from 'fast-check';

const DEFAULT_SEED = 20261222;

export const TIMEOUT_MS = 120_000;

function envInt(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function check<T>(arb: fc.Arbitrary<T>, holds: (value: T) => void, runs = 400): void {
  const seed = envInt('RANDOM_SEED') ?? DEFAULT_SEED;
  const scale = envInt('RANDOM_SCALE') ?? 1;
  fc.assert(
    fc.property(arb, (value) => {
      holds(value);
    }),
    { seed, numRuns: runs * scale },
  );
}
