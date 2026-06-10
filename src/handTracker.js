// Camera + hand-pose detector lifecycle.
//
// Uses the TensorFlow.js `hand-pose-detection` model. Prefers the MediaPipe
// runtime (best 3D quality) and transparently falls back to the pure-TFJS
// runtime if the MediaPipe WASM assets fail to load.
//
// Relies on these UMD globals being present (loaded via <script> in index.html):
//   handPoseDetection, tf (core + backend-webgl), Hands (@mediapipe/hands)

const MEDIAPIPE_SOLUTION_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands';

export class HandTracker {
  constructor() {
    this.video = null;
    this.detector = null;
    this.runtime = null;
    this.ready = false;
  }

  /**
   * Request the webcam and attach the stream to `videoEl`.
   * Resolves once the video has real dimensions and is playing.
   */
  async startCamera(videoEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'Camera API unavailable. Serve this app over https:// or http://localhost.'
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });

    videoEl.srcObject = stream;
    this.video = videoEl;

    await new Promise((resolve) => {
      const onReady = () => {
        videoEl.removeEventListener('loadeddata', onReady);
        resolve();
      };
      if (videoEl.readyState >= 2) resolve();
      else videoEl.addEventListener('loadeddata', onReady);
    });

    await videoEl.play();
    // Guard against zero-dimension frames on some browsers.
    if (!videoEl.videoWidth) {
      await new Promise((r) => setTimeout(r, 200));
    }
    return { width: videoEl.videoWidth, height: videoEl.videoHeight };
  }

  /** Create the detector. Tries MediaPipe runtime, falls back to TFJS. */
  async createDetector() {
    if (typeof handPoseDetection === 'undefined') {
      throw new Error('hand-pose-detection library failed to load (check network).');
    }

    const model = handPoseDetection.SupportedModels.MediaPipeHands;

    try {
      this.detector = await handPoseDetection.createDetector(model, {
        runtime: 'mediapipe',
        solutionPath: MEDIAPIPE_SOLUTION_PATH,
        modelType: 'full',
        maxHands: 2,
      });
      this.runtime = 'mediapipe';
    } catch (err) {
      console.warn('MediaPipe runtime failed, falling back to TFJS runtime.', err);
      if (typeof tf !== 'undefined') {
        try {
          await tf.setBackend('webgl');
          await tf.ready();
        } catch (_) {/* backend may already be set */}
      }
      this.detector = await handPoseDetection.createDetector(model, {
        runtime: 'tfjs',
        modelType: 'full',
        maxHands: 2,
      });
      this.runtime = 'tfjs';
    }

    this.ready = true;
    return this.runtime;
  }

  /**
   * Run one inference pass over the current video frame.
   * Returns the model's hand array (possibly empty). `flipHorizontal` is kept
   * false; the app mirrors coordinates itself for a natural selfie view.
   */
  async estimate() {
    if (!this.ready || !this.video || this.video.readyState < 2) return [];
    try {
      return await this.detector.estimateHands(this.video, { flipHorizontal: false });
    } catch (err) {
      console.warn('estimateHands failed for a frame:', err);
      return [];
    }
  }

  dispose() {
    if (this.detector && this.detector.dispose) this.detector.dispose();
    if (this.video && this.video.srcObject) {
      for (const track of this.video.srcObject.getTracks()) track.stop();
    }
    this.ready = false;
  }
}
