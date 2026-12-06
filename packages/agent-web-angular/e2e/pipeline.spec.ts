import { test } from './test.ts'
import { pipelineRunScenario } from '../../agent-web-element/e2e/pipeline-run.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `injectPipeline` in a real browser, shown in `<dd-pipeline-editor>`: a scripted run (`runNode`)
 * on a TEST-ONLY JIT Angular page (`page/pipeline.ts`) - the cards follow the run, a pause holds
 * the next step, a resume with a note lets it go. The scenario is the element's
 * `e2e/pipeline-run.ts`, the same for every binding.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('pipeline')
})
test.afterAll(async () => {
  await site.close()
})

test('a pipeline run in <dd-pipeline-editor>: live cards, pause, resume with a note', async ({
  page,
}) => {
  await page.goto(site.url)
  await page.waitForFunction(() => (window as { angularReady?: boolean }).angularReady === true)
  await pipelineRunScenario(page, 'angular')
})
