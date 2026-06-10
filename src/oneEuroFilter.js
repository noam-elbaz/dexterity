// One Euro Filter — adaptive low-pass smoothing for noisy interactive signals.
//
// Reference: Casiez, Roussel, Vogel, "1€ Filter: A Simple Speed-based Low-pass
// Filter for Noisy Input in Interactive Systems" (CHI 2012).
//
// The key property: at low speeds it smooths hard (kills jitter when the hand is
// roughly still), and at high speeds it loosens up (kills lag when the hand
// moves fast). That is exactly what we want for hand tracking.

class LowPassFilter {
  constructor(alpha) {
    this.setAlpha(alpha);
    this.initialized = false;
    this.y = 0;
    this.s = 0;
  }

  setAlpha(alpha) {
    // Clamp to a sane (0, 1] range so a bad cutoff can never blow up.
    this.alpha = Math.min(1, Math.max(1e-6, alpha));
  }

  filter(value, alpha) {
    if (alpha !== undefined) this.setAlpha(alpha);
    let result;
    if (this.initialized) {
      result = this.alpha * value + (1 - this.alpha) * this.s;
    } else {
      result = value;
      this.initialized = true;
    }
    this.y = value;
    this.s = result;
    return result;
  }

  hasLastRawValue() {
    return this.initialized;
  }

  lastRawValue() {
    return this.y;
  }

  reset() {
    this.initialized = false;
  }
}

export class OneEuroFilter {
  /**
   * @param {object} opts
   * @param {number} opts.minCutoff  Lower = more smoothing when (near) still.
   * @param {number} opts.beta       Higher = less lag when moving fast.
   * @param {number} opts.dCutoff    Cutoff for the derivative low-pass.
   * @param {number} opts.freq       Initial sampling frequency (Hz) guess.
   */
  constructor({ minCutoff = 1.0, beta = 0.0, dCutoff = 1.0, freq = 30 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.freq = freq;
    this.x = new LowPassFilter(this._alpha(minCutoff));
    this.dx = new LowPassFilter(this._alpha(dCutoff));
    this.lastTime = null;
  }

  _alpha(cutoff) {
    const te = 1 / this.freq;
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / te);
  }

  setParams({ minCutoff, beta, dCutoff }) {
    if (minCutoff !== undefined) this.minCutoff = minCutoff;
    if (beta !== undefined) this.beta = beta;
    if (dCutoff !== undefined) this.dCutoff = dCutoff;
  }

  /**
   * @param {number} value      New raw sample.
   * @param {number} timestamp  Seconds (monotonic). Optional but recommended.
   */
  filter(value, timestamp = null) {
    if (this.lastTime != null && timestamp != null && timestamp > this.lastTime) {
      this.freq = 1 / (timestamp - this.lastTime);
    }
    this.lastTime = timestamp;

    const prev = this.x.hasLastRawValue() ? this.x.lastRawValue() : value;
    const dValue = (value - prev) * this.freq;
    const edValue = this.dx.filter(dValue, this._alpha(this.dCutoff));

    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.x.filter(value, this._alpha(cutoff));
  }

  reset() {
    this.x.reset();
    this.dx.reset();
    this.lastTime = null;
  }
}

/**
 * Smooths a flat array of numbers (e.g. interleaved x,y,z coordinates) with one
 * independent One Euro filter per channel. Used for the 21×3 hand landmarks and
 * for the small per-hand root/scale signal.
 */
export class ArraySmoother {
  constructor(size, params) {
    this.params = params;
    this.filters = Array.from({ length: size }, () => new OneEuroFilter(params));
  }

  setParams(params) {
    this.params = { ...this.params, ...params };
    for (const f of this.filters) f.setParams(params);
  }

  /**
   * @param {number[]} values   Raw values (length === size).
   * @param {number}   timestamp Seconds.
   * @param {number[]} [out]    Optional reusable output array.
   */
  filter(values, timestamp, out = new Array(this.filters.length)) {
    for (let i = 0; i < this.filters.length; i++) {
      out[i] = this.filters[i].filter(values[i], timestamp);
    }
    return out;
  }

  reset() {
    for (const f of this.filters) f.reset();
  }
}
