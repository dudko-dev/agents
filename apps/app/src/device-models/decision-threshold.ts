/**
 * The confidence the classifier on this device must reach before its answer is used (the core's
 * `decision.confidenceThreshold`). MEASURED on the real weights (`tests/decision-device.test.ts`
 * with DEVICE_DECISION_LIVE, 2026-12-08, the labelled set of 40 triage and 16 replan questions):
 * the triage - 21 of 40 right overall, 18 of 27 at 0.6, 9 of 9 at 0.7, 4 of 4 at 0.8; the replan
 * never reached 0.6 (7 of 16 right overall), so it always falls back to the replanner. At 0.7 the
 * classifier answers about a quarter of the triage questions, every one of them right here, and
 * leaves the rest to the model call. A weak judge, kept to where it was right.
 */
export const DEVICE_DECISION_THRESHOLD = 0.7

/**
 * The same classifier's FLOAT16 weights (Xenova's `onnx/model_fp16.onnx` at the same commit), which
 * the Flutter app runs where CoreML computes them on the graphics chip (iOS / macOS; the 8-bit
 * weights and [DEVICE_DECISION_THRESHOLD] everywhere else, this web app included): a threshold of
 * their own, MEASURED the same way (`tests/decision-device.test.ts` with DEVICE_DECISION_LIVE and
 * DEVICE_DECISION_DTYPE=fp16, 2026-12-17, the same labelled set). The float16 weights answer as
 * the float32 model does - far more sure of themselves than the 8-bit ones, and often wrongly so:
 * the triage 31 of 40 right overall, 25 of 30 at 0.7, 18 of 21 at 0.9, 16 of 17 at 0.94, 9 of 9 at 0.99, 5 of 5
 * at 0.995; the replan 9 of 16 right overall, sure of itself when wrong (a wrong answer at
 * 0.9931), so it reaches 90 % only where it answers nothing - above 0.9932. At 0.995 the
 * classifier answers an eighth of the triage questions, every one of them right here, and leaves
 * the replan to the replanner, as the 8-bit weights do at 0.7. A thin margin over the replan's
 * 0.9931: measure again before lowering it.
 */
export const DEVICE_DECISION_THRESHOLD_FP16 = 0.995

/** The threshold of the weights the classifier runs (`q8` - the 8-bit ones - or `fp16`). */
export const deviceDecisionThresholdOf = (dtype: 'q8' | 'fp16'): number =>
  dtype === 'fp16' ? DEVICE_DECISION_THRESHOLD_FP16 : DEVICE_DECISION_THRESHOLD
