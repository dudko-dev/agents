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
