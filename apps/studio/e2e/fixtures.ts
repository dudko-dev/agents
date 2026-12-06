// The pipeline the editor's browser tests draw on: a writer and a reviewer in a loop, then the
// publisher (the first example of the demo's old /pipeline/ page). The tests put it on the canvas
// with Import JSON, so they stand whatever the Studio's examples become.
export const REVIEW_LOOP = {
  version: 1,
  name: 'Write, review, publish',
  entry: 'writer',
  nodes: [
    {
      id: 'writer',
      name: 'Writer',
      instructions:
        'Write the text the request asks for. If a reviewer sent notes, rewrite the text so that every note is addressed. Reply with the text only.',
      position: { x: 0, y: 40 },
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      instructions:
        'Review the text against the request. Be strict and concrete: list what must change, or say that it is ready.',
      routes: [
        { label: 'approved', description: 'the text is ready to publish as it is' },
        { label: 'revise', description: 'the text needs another pass' },
      ],
      position: { x: 380, y: 0 },
    },
    {
      id: 'publisher',
      name: 'Publisher',
      instructions:
        'Format the approved text for publication: a title, short paragraphs, no commentary.',
      position: { x: 760, y: 40 },
    },
  ],
  edges: [
    { id: 'e0', from: 'writer', to: 'reviewer' },
    { id: 'e1', from: 'reviewer', to: 'publisher', when: { kind: 'route', label: 'approved' } },
    { id: 'e2', from: 'reviewer', to: 'writer', when: { kind: 'otherwise' } },
  ],
  limits: { maxNodeVisits: 3 },
}

// A researcher, then an archivist that writes a file (Workspace files): the tool-call tests.
export const RESEARCH_TO_FILE = {
  version: 1,
  name: 'Research to a file',
  entry: 'researcher',
  nodes: [
    {
      id: 'researcher',
      name: 'Researcher',
      instructions:
        'Answer the request in a few short paragraphs: the facts that matter, no filler.',
      position: { x: 0, y: 40 },
    },
    {
      id: 'archivist',
      name: 'Archivist',
      instructions:
        'Save the text you were given as a Markdown file under /notes/ with fs_write (a short file name from its subject), then reply with the path you wrote and one line on what is in it.',
      tools: ['files'],
      position: { x: 380, y: 40 },
    },
  ],
  edges: [{ id: 'e0', from: 'researcher', to: 'archivist' }],
}

/** "New pipeline", then this definition imported through the editor's Import JSON. */
export const importDefinition = async (
  page: import('@playwright/test').Page,
  definition: unknown = REVIEW_LOOP,
  file = 'review-loop.json',
) => {
  await page.getByRole('button', { name: 'New pipeline' }).click()
  await page.locator('.st-editor .awr-pipeline input[type=file]').setInputFiles({
    name: file,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(definition)),
  })
}

// A builder that must leave /site/index.html (its `settings.outputs`) and a reviewer that sends it
// back: the check of a node's declared files (a node that only CLAIMS a page is asked again, and
// what is still missing goes under its output for the review).
export const CLAIMED_PAGE = {
  version: 1,
  name: 'Claimed page',
  entry: 'builder',
  nodes: [
    {
      id: 'builder',
      name: 'Builder',
      instructions:
        'Build the page: write /site/index.html with fs_write - a long page in parts with append: true - then fs_list /site and reply with what is really there.',
      tools: ['files'],
      settings: { outputs: ['/site/index.html'] },
      position: { x: 0, y: 40 },
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      instructions:
        'Review the page: fs_list /site first. Each finding with its severity; only critical or high ones block.',
      tools: ['files'],
      routes: [
        { label: 'approved', description: 'no critical or high finding is left' },
        { label: 'fix', description: 'at least one critical or high finding' },
      ],
      position: { x: 380, y: 40 },
    },
  ],
  edges: [
    { id: 'e0', from: 'builder', to: 'reviewer' },
    { id: 'e1', from: 'reviewer', to: 'builder', when: { kind: 'route', label: 'fix' } },
  ],
  limits: { maxNodeVisits: 2 },
}
