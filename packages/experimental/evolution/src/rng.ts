/**
 * Named deterministic randomness. No engine decision uses Math.random or a
 * clock value.
 * @module @deepseek-ai/dsh-evolution/rng
 */

/**
 * FNV-1a over a string, returned as an unsigned 32-bit integer.
 * @param text - seed string.
 * @returns the 32-bit hash.
 */
export function hashSeed(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Stateful mulberry32 generator. */
export class Rng {
  private state: number

  /** @param seed - named seed; equal seeds produce equal streams. */
  constructor(seed: string) {
    this.state = hashSeed(seed)
  }

  /**
   * Advance the generator.
   * @returns the next value in [0, 1).
   */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let value = this.state
    value = Math.imul(value ^ value >>> 15, value | 1)
    value ^= value + Math.imul(value ^ value >>> 7, value | 61)
    return ((value ^ value >>> 14) >>> 0) / 4294967296
  }

  /**
   * Draw one bounded integer.
   * @param count - exclusive positive upper bound.
   * @returns an integer in [0, count).
   */
  int(count: number): number {
    return Math.floor(this.next() * count)
  }
}
