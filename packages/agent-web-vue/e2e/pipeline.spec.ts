import { test } from './test.ts'
import { pipelineRunScenario } from '../../agent-web-element/e2e/pipeline-run.ts'
import { PIPELINE_HTML, startPageServer, type IPageServer } from './page-server.ts'

/**
 * `usePipeline` in a real browser, shown in `<dd-pipeline-editor>`: a scripted run (`runNode`) on
 * a TEST-ONLY Vue page (`fixtures/pipeline-page.ts`) - the cards follow the run, a pause holds the
 * next step, a resume with a note lets it go. The scenario is the element's `e2e/pipeline-run.ts`,
 * the same for every binding.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('pipeline-page.ts', PIPELINE_HTML)
})
test.afterAll(async () => {
  await site.close()
})

test('a pipeline run in <dd-pipeline-editor>: live cards, pause, resume with a note', async ({
  page,
}) => {
  await page.goto(site.url)
  await pipelineRunScenario(page, 'vue')
})
