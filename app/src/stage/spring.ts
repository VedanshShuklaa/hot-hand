/** Moves a number towards a target like a weight on a spring. Change the target any time. */
export class Spring {
  v = 0
  target: number
  constructor(public x: number, public stiffness = 170, public damping = 24) { this.target = x }

  /** Jumps straight to a value and stops. */
  set(x: number) { this.x = this.target = x; this.v = 0 }

  step(seconds: number) {
    // Small steps keep stiff springs stable when a frame is late.
    const steps = Math.max(1, Math.ceil(seconds * 240)), dt = seconds / steps
    for (let i = 0; i < steps; i++) {
      this.v += (this.stiffness * (this.target - this.x) - this.damping * this.v) * dt
      this.x += this.v * dt
    }
    return this.x
  }
}
