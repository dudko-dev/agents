// The ui package's pipeline-format, run from its SOURCE (packages/agent-web-ui/src) with Node's
// type stripping, as the oracle of tests/pipeline_format.rs: the Rust side sends a list of
// questions on stdin (JSON), this answers each with what the TypeScript says. Also hands out the
// ui package's own test vectors (tests/fixtures/pipeline-documents.ts). Nothing is copied: a
// change to the TypeScript changes the answers, and the Rust test fails until the port follows.
//
//   node --experimental-strip-types pipeline_format.mjs < questions.json > answers.json
import { register } from 'node:module'
import { readFileSync } from 'node:fs'

// The ui package's sources import `./x.js` (tsup resolves them to `.ts`): do the same here.
register(
  'data:text/javascript,' +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        try { return await next(s, c) } catch (e) {
          if (s.startsWith('.') && s.endsWith('.js')) return next(s.slice(0, -3) + '.ts', c)
          throw e
        }
      }`,
    ),
)

const ui = new URL('../../../agent-web-ui/', import.meta.url)
const f = await import(new URL('src/pipeline-format.ts', ui))
const fx = await import(new URL('tests/fixtures/pipeline-documents.ts', ui))

const asList = (r) => (r === null || r === undefined ? undefined : r)

const answer = ({ op, args }) => {
  switch (op) {
    case 'fixtures':
      return {
        fake: Object.fromEntries(Object.entries(fx.fake).map(([k, make]) => [k, make()])),
        full: fx.fullDocument(),
        minimal: fx.minimalDocument(),
        invalid: fx.invalidDocuments(),
      }
    case 'validate': {
      const v = f.validatePipelineDocument(args)
      return { ok: v.ok, errors: v.errors }
    }
    case 'secretKind':
      return f.secretKindOf(args) ?? null
    case 'isSecretKey':
      return f.isSecretKey(args)
    case 'nameOf':
      return f.pipelineNameOf(args)
    case 'toDefinition':
      return f.documentToDefinition(args)
    case 'toDocument':
      return f.definitionToDocument(args[0], args[1] ?? {})
    case 'canonical':
      return f.canonicalPipelineDocument(args)
    case 'equal':
      return f.pipelineDocumentsEqual(args[0], args[1])
    case 'references':
      return f.pipelineReferences(args)
    case 'unresolved': {
      const r = args[1]
      return f.unresolvedReferences(args[0], {
        ...(r.tools ? { tools: r.tools } : {}),
        ...(r.mcpServers ? { mcpServers: r.mcpServers } : {}),
        ...(r.skills ? { skills: r.skills } : {}),
        ...(r.models ? { models: r.models } : {}),
        ...(r.secrets ? { secrets: r.secrets } : {}),
      })
    }
    case 'agentSettingsOf':
      return f.nodeAgentSettingsOf(asList(args))
    case 'agentSettingsProblems':
      return f.nodeAgentSettingsProblems(asList(args))
    case 'withAgentSettings':
      return f.withNodeAgentSettings(asList(args[0]), args[1]) ?? null
    case 'schema':
      return f.pipelineDocumentJsonSchema
    case 'emptyDocument':
      return f.emptyPipelineDocument(args)
    default:
      throw new Error(`unknown question ${op}`)
  }
}

const questions = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify(questions.map(answer)))
