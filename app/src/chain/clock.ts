/**
 * Works out what time it is on the rollup. Its clock only tells whole seconds and every answer
 * spends a moment on the way, so one answer says little, but a few of them together say a lot.
 */
export class ClockGuess {
  /** The rollup's clock is ahead of ours by something between these two, in seconds. */
  private low = -Infinity
  private high = Infinity

  /** How far apart the two limits still are. */
  get width() { return this.high - this.low }

  /** Takes in an answer, with our own time when we asked and when the answer came. */
  add(asked: number, answered: number, seconds: number) {
    const low = seconds - answered, high = seconds + 1 - asked
    this.low = Math.max(this.low, low)
    this.high = Math.min(this.high, high)
    // The answers contradict each other when one of the clocks was changed, so only the last one counts.
    if (this.low >= this.high) [this.low, this.high] = [low, high]
  }

  at(ours: number) { return ours + (this.low + this.high) / 2 }
}
