// The pipeline the first screen offers to start from: a writer, a reviewer that sends the draft
// back once at most, and the final answer. A document of the definition format, like any version.
import type { PipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'

export const EXAMPLE_REQUEST =
  'A short release note for version 2: pipelines run in the browser now'

export const EXAMPLE: PipelineDocument = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'draft-and-review',
  title: 'Draft and review',
  entry: 'writer',
  limits: { maxNodeVisits: 2 },
  nodes: [
    {
      id: 'writer',
      name: 'Writer',
      instructions:
        'Write the text the request asks for. If the reviewer sent notes, rewrite it so that every note is addressed. Reply with the text only.',
      position: { x: 0, y: 40 },
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      instructions:
        'Review the text against the request. Approve it when it is ready; otherwise list concretely what must change.',
      routes: [
        { label: 'approved', description: 'the text is ready as it is' },
        { label: 'revise', description: 'the text needs another pass' },
      ],
      position: { x: 380, y: 0 },
    },
    {
      id: 'editor',
      name: 'Editor',
      instructions: 'Give the approved text its final form: a title and short paragraphs.',
      position: { x: 760, y: 40 },
    },
  ],
  edges: [
    { id: 'e0', from: 'writer', to: 'reviewer' },
    { id: 'e1', from: 'reviewer', to: 'editor', when: { kind: 'route', label: 'approved' } },
    { id: 'e2', from: 'reviewer', to: 'writer', when: { kind: 'otherwise' } },
  ],
}
