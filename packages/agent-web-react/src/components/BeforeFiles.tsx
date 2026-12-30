import { Component, type ReactNode } from 'react'

/** Calls `take` when `files` are about to change on screen: the page still shows the old ones. */
export class BeforeFiles extends Component<{
  files: unknown
  take: () => void
  children: ReactNode
}> {
  override getSnapshotBeforeUpdate(previous: Readonly<{ files: unknown }>): null {
    if (previous.files !== this.props.files) this.props.take()
    return null
  }
  // (React asks for it beside the one above.)
  override componentDidUpdate(): void {}
  override render(): ReactNode {
    return this.props.children
  }
}
