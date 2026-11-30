// The generic canvas's maths (pure functions) and its strings: nothing of agents, no React, no
// import at all. The React canvas (`@dudko.dev/agent-web-react/pipeline`'s `Canvas`) draws with it;
// another framework's canvas can too.
export { defaultCanvasLabels } from './labels.js'
export type { CanvasLabels } from './labels.js'
export {
  boundsOf,
  centerOn,
  clamp,
  curvePath,
  curvePoint,
  DEFAULT_MAX_ZOOM,
  DEFAULT_MIN_ZOOM,
  distanceToCurve,
  edgeCurve,
  fitViewport,
  hitEdge,
  hitNode,
  IDENTITY_VIEWPORT,
  inputAnchor,
  isRectVisible,
  outputAnchor,
  panBy,
  pinchViewport,
  readingOrder,
  rectContains,
  screenToWorld,
  snapPoint,
  snapTo,
  worldToScreen,
  zoomAt,
} from './geometry.js'
export type {
  Curve,
  EdgeCurveOptions,
  FitOptions,
  Point,
  Rect,
  Size,
  Viewport,
} from './geometry.js'
