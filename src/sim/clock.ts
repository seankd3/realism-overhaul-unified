export const STEP_SECONDS = 0.01;

/** Accumulate fractional ticks across display frames, replay calls and input batches. */
export class FixedClock {
  private remainder = 0;

  ticks(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Invalid elapsed time');
    this.remainder += seconds;
    const count = Math.floor((this.remainder + 1e-10) / STEP_SECONDS);
    this.remainder -= count * STEP_SECONDS;
    return count;
  }
}
