import { GraphSheet, type GraphSheetProps } from '@dudko.dev/agent-web-react/pipeline'
import '@dudko.dev/agent-web-react/pipeline.css'
import { appearanceTheme, useAppearance } from './appearance.ts'

// The graph of agents of a run in the Orchestrator mode (`/orchestrate`), in the React package's
// sheet - a chunk of its own, loaded the first time a graph is opened (the canvas and the editor
// are not in the chat's code).
export default function GraphView(props: GraphSheetProps) {
  // In the scheme of the app's look (Paper and High contrast are light).
  const appearance = useAppearance()
  return <GraphSheet {...props} theme={appearanceTheme(appearance)} />
}
