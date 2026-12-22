export function plainOptions<T extends object>(arg: unknown, keys: readonly (keyof T & string)[]): T | undefined {
  if (!arg || typeof arg !== 'object' || Array.isArray(arg)) {
    return undefined;
  }
  const proto = Object.getPrototypeOf(arg) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    return undefined;
  }
  return Object.keys(arg).every((k) => (keys as readonly string[]).includes(k)) ? (arg as T) : undefined;
}

export function oneOf<T extends string>(arg: unknown, allowed: readonly T[]): T | undefined {
  return typeof arg === 'string' && (allowed as readonly string[]).includes(arg) ? (arg as T) : undefined;
}

export function stringArg(arg: unknown): string | undefined {
  return typeof arg === 'string' ? arg : undefined;
}

export function nullableStringArg(arg: unknown): string | null | undefined {
  return typeof arg === 'string' || arg === null ? arg : undefined;
}

export function positionArg(arg: unknown): number | undefined {
  return typeof arg === 'number' && Number.isInteger(arg) && arg >= 0 ? arg : undefined;
}

export function booleanArg(arg: unknown): boolean | undefined {
  return typeof arg === 'boolean' ? arg : undefined;
}

export function bookmarkNumberArg(arg: unknown): number | 'next' | null | undefined {
  if (arg === null || arg === 'next') {
    return arg;
  }
  return typeof arg === 'number' && Number.isInteger(arg) && arg >= 1 && arg <= 9 ? arg : undefined;
}

export function stringArrayArg(arg: unknown): string[] | undefined {
  return Array.isArray(arg) && arg.every((x): x is string => typeof x === 'string') ? arg : undefined;
}
