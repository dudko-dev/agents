import { test } from './test.ts'
import { pipelineRunScenario } from '../../agent-web-element/e2e/pipeline-run.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `createPipeline` in a REAL Svelte component (Svelte 5 with runes, and Svelte 4), shown in
 * `<dd-pipeline-editor>`: the README's pipeline example compiled at test time against the built
 * package, a scripted run (`runNode`) - the cards follow the run, a pause holds the next step, a
 * resume with a note lets it go. The scenario is the element's `e2e/pipeline-run.ts`, the same for
 * every binding.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

for (const major of [5, 4] as const) {
  test(`Svelte ${major}: a pipeline run in <dd-pipeline-editor> - live cards, pause, resume with a note`, async ({
    page,
  }) => {
    await page.goto(site.pipelineUrl(major))
    await pipelineRunScenario(page, major === 5 ? 'svelte' : 'svelte4')
  })
}
