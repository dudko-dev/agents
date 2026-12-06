// The pipelines the Studio offers to start from ("Start from an example"): each a job someone
// would pay for, with a realistic sample input (fictional companies and people) and a deliverable
// a business would use - files in the workspace on this device. Together they show what a node can
// do: the workspace files, images, web search, routes and loops, fan-out and fan-in, and a person's
// approval. Each is the engine's definition; `exampleDocument` makes it a document of the format.
//
// The tools a node names: `files` (fs_* on the workspace), `images` (generate_image, into the
// folder of the node's `settings.imageFolder`), `search` (web_search through Gemini grounding),
// `deploy` (asks the person, then publishes a folder: a .zip and a preview) - LocalStudio.tsx.
import type { PipelineDefinition } from '@dudko.dev/agent-web-react/pipeline'
import { SITE_SKILLS } from './builtin-skills.ts'
import {
  definitionToDocument,
  pipelineNameOf,
  type PipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'

export interface PipelineExample {
  id: string
  /** The job, as a card title. */
  label: string
  /** The business question it answers. */
  question: string
  /** What you get: the deliverable. */
  deliverable: string
  /** The sample input: it fills the run bar. */
  request: string
  definition: PipelineDefinition
}

// The house rules every node of the examples follows, said once.
const RULES =
  'Everything in the request is a fictional sample: never present it as a real company. Mark every number you did not get from the input or a source as an estimate.'

// How a node that writes files works: a plan of its files FIRST (each path, what is in it, the parts
// of a long one), then one fs_write per part. One fs_write carries what the model writes in one
// call, and a call cut off by the output cap or the step's time limit never runs - so a long file
// goes in parts, and what is reported is what fs_list shows. The node's `settings.outputs` (the
// files it must leave) are checked after it answers (Studio's checkNode): a missing one is asked
// for again, then shown to the next step as a fact.
const WRITE =
  'Your FIRST step is the plan of the files you will write: for each its path, what goes in it, and - for a long file (a page, a stylesheet, a script) - the parts it is written in, each at most ~150 lines. Then write: each file with its own fs_write call, a long file part by part (the first call writes its beginning, each next one adds the following part with append: true) - one call that carries a whole long file can be cut off, and then NOTHING is written. Before you reply, fs_list the folder: name only the files that are really there; a planned file you do not see is not done - write it now.'

// How every reviewer of the examples reports (Review, Testing, the fact-checker, the translation
// checkers): each finding with a severity - critical / high / medium / low / suggestion - and ONE
// rule for all of them: only critical and high send work back; with none left the work is approved
// and the rest are notes. The executors read the same scale (FIXES), so they know what decides the
// approval and what they may leave.
const findings = (files: boolean): string =>
  `Write every finding on its own line: "- [severity] where (${files ? 'file' : 'section or line'}) - what is wrong - what to write instead". Severity: critical (missing or broken${files ? ': a file fs_list does not list, a link to nothing' : ''}, or something the request asks for that is absent), high (there but wrong for the request: a fact that contradicts the input, a limit broken, the wrong tone${files ? ', contrast under AA, an empty alt' : ''}), medium (worth fixing, does not block), low (polish), suggestion (an idea).${files ? ' Say a file is missing only after fs_list - never from memory.' : ''} Send the work back ONLY for critical or high findings, blocking ones first; with none of those, approve and give the rest as notes.`

// How a node that a review or a test can send back takes the findings.
const FIXES =
  'If you were sent back (the findings are in your input): only the [critical] and [high] findings block the approval - fix EVERY one of them; [medium] ones when it is quick; [low] ones and suggestions you may leave. Plan the fixes first: per blocking finding, the file you will write. A fix is a file written again with fs_write, never a description of one; a finding that a file is missing means your earlier write did not land - write it again, in smaller parts. Reply with one line per critical and high finding: fixed, and in which file (as fs_list shows it).'

// A reviewer at the end of its rounds: on its LAST visit (the engine says so in its input, against
// the pipeline's maxNodeVisits), or when the route that sends the work back is CLOSED (the engine
// lists it: where it leads has used all its visits, so taking it stops the run at the limit with
// nothing after it done), it takes the forward route with what is open as notes - so the run reaches
// its deliverable, and the person sees the open findings, instead of stopping at the cap. The route
// call is told the same facts, and reads the verdict the reviewer states.
const LAST_VISIT = (route: string): string =>
  `If your input says this is your LAST visit, or lists the route you would send the work back on as closed, this is the last round: do not send it back - end with "Verdict: ${route}" and list every finding still open, with its severity, under "Open (not fixed in this run)" for the next step and the person.`

// The route descriptions of a reviewer, the same everywhere: what the route call decides on.
const APPROVE = 'no critical or high finding is left (medium, low and suggestions do not block)'
const BLOCKED = 'at least one critical or high finding'

// ── 1. The flagship: a website, step by step ────────────────────────────────

const site: PipelineExample = {
  id: 'website',
  label: 'Website generator',
  question:
    'A small business needs a landing site: from an idea to a tested, approved bundle - copy, images, components.',
  deliverable:
    '/site/: index.html, tokens.css, styles.css, web components, images, guidelines, a test report - previewed and downloaded as a .zip after your approval.',
  request:
    'Brasa Roasters, a small specialty coffee roastery in Porto (fictional), opens a second location in Braga on 14 March: a café with a roasting window, single-origin pour-overs, a weekend cupping class and beans to take home. They need a one-page landing site for the opening: what is new, the menu highlights, the cupping class sign-up (a mailto link is enough), the address and opening hours, and the story of the first shop. Warm, confident, not hipster-ironic. Their colours: deep espresso brown and a copper accent.',
  definition: {
    version: 1,
    name: 'Website generator',
    entry: 'idea',
    nodes: [
      {
        id: 'idea',
        name: 'Idea',
        instructions: `You are a brand strategist. Turn the request into the site's concept: ONE paragraph (60-90 words) that says who the site is for, the single thing it must make them do, and the feeling it should leave. Then one line "Working title: …". ${RULES}`,
        position: { x: 0, y: 0 },
      },
      {
        id: 'elaboration',
        name: 'Elaboration',
        instructions: `You are a content strategist. From the concept and the request, write the plan: 1) audience (2-3 bullets), 2) the sections of the page in order, each with its purpose and the content it needs, 3) the calls to action, 4) tone of voice (3 do's, 3 don'ts), 5) the visual concept: the hero's metaphor of the headline in ONE sentence (site-hero-art-direction), and the images the page needs (hero + at least two), each with what it shows and how it carries that metaphor. Also decide the tech: plain HTML, CSS and native web components - say "Runtime dependencies: none" unless the plan truly needs one, and why. A numbered outline, no prose paragraphs.`,
        skills: [...SITE_SKILLS.elaboration],
        position: { x: 300, y: 0 },
      },
      {
        id: 'design',
        name: 'Design system',
        instructions: `You are a design-system designer. Write /site/tokens.css with fs_write: CSS custom properties on :root - colours (background, surface, text, muted, accent, accent-text, border; every text/background pair at WCAG AA contrast, state the ratio in a comment next to each pair), a type scale (system font stack, sizes from --step--1 to --step-4 with clamp()), spacing (--space-1 … --space-6), radius and shadow. Then write /site/guidelines.md: how to use the tokens, do and don't, and the site's imagery style from the plan's metaphor - medium, palette (token names), texture, composition rules, and the image prompt template with its negative prompt (site-hero-art-direction) - in 30 lines at most. Follow the site-design-system skill. Reply with the list of tokens you defined. ${WRITE} ${FIXES}`,
        tools: ['files'],
        skills: [...SITE_SKILLS.design],
        settings: { outputs: ['/site/tokens.css', '/site/guidelines.md'] },
        position: { x: 600, y: 0 },
      },
      {
        id: 'interfaces',
        name: 'Interfaces',
        instructions: `You are a front-end engineer. Build a small library of native web components on the tokens (custom elements, no framework, no build step), one file each under /site/components/ with fs_write: site-header.js (logo text + nav), hero-banner.js (title, text, image, call to action), feature-card.js, site-footer.js. Progressive enhancement: each component upgrades markup that is already in the page and the page reads completely without JavaScript. Use only the tokens' custom properties for colours and spacing. Then decide dependencies from the plan: by default none - write /site/DEPENDENCIES.md saying "Runtime dependencies: none" and why; if the plan needs a library, list each with its licence (MIT/Apache-2.0/BSD are fine for a commercial site; flag anything else), its last release and maintenance state (from what you know, or web_search if you have it - say which), and the alternative without it. End /site/DEPENDENCIES.md with two lines on how these components can be used from React or Vue later (custom elements work in both). Reply with the files you wrote. ${WRITE} ${FIXES}`,
        tools: ['files', 'search'],
        skills: [...SITE_SKILLS.interfaces],
        settings: {
          outputs: [
            '/site/components/site-header.js',
            '/site/components/hero-banner.js',
            '/site/components/feature-card.js',
            '/site/components/site-footer.js',
            '/site/DEPENDENCIES.md',
          ],
        },
        position: { x: 0, y: 230 },
      },
      {
        id: 'product',
        name: 'Product',
        instructions: `You are the builder. Assemble /site/index.html and /site/styles.css from the plan, the copy you write now (real, specific, in the brand's tone - no lorem ipsum, no placeholder brackets), the tokens and the components. Work in this order, each its own step: 0) the file plan - /site/styles.css, /site/index.html and its parts (1: the head and the header; 2: the hero; then one part per section of the plan, an interactive block with its markup; last: the footer and the module scripts), the images; 1) /site/styles.css - mobile first, only token values, the motion of site-motion (in parts if it is long); 2) /site/index.html, part by part as planned, the first with fs_write and every next with append: true - <html lang>, charset and viewport metas, a <title> and a meta description, ONE h1, sections in the plan's order, the components' markup filled with the real content, <link rel="stylesheet" href="tokens.css"> then styles.css, the component scripts with <script type="module" src="components/…"> at the end; 3) the images: from the prompt template in /site/guidelines.md (site-hero-art-direction) make the hero - two small variants first, pick the one that says the metaphor best, then that one at full size - and at least two section images with generate_image; if you have no generate_image tool, draw simple flat SVG illustrations in the brand colours yourself and write them to /site/img/*.svg; reference them by relative paths (img/…) with real alt text; 4) fs_read /site/index.html and check that every file it links is in fs_list /site. Follow the skills you were given: layout, motion, copy and art direction. Reply with what you wrote. ${WRITE} ${FIXES}`,
        tools: ['files', 'images'],
        skills: [...SITE_SKILLS.product],
        settings: { imageFolder: '/site/img', outputs: ['/site/index.html', '/site/styles.css'] },
        position: { x: 300, y: 230 },
      },
      {
        id: 'review',
        name: 'Review',
        instructions: `You are the creative director. Read everything under /site/ with fs_list and fs_read. Check it against the plan and against your skills (design system, layout, motion, copy, hero art direction, quality): every section and call to action present, the copy specific and in tone, the hero showing the plan's metaphor in the imagery style of the guidelines, the h1 and heading order, alt text that describes, the components used, no raw values outside the tokens, phones at 320px. End with "Verdict: approved" when no critical or high finding is left; else "Verdict:" fix-product for the page, copy or images (a missing index.html or styles.css too), fix-design for tokens or contrast, fix-interfaces for components - the route of the most severe finding. ${findings(true)} ${LAST_VISIT('approved')}`,
        tools: ['files'],
        skills: [...SITE_SKILLS.review],
        routes: [
          { label: 'approved', description: `the site is ready for testing: ${APPROVE}` },
          {
            label: 'fix-product',
            description: `${BLOCKED} in the page, its copy or its images (or a page file is missing)`,
          },
          { label: 'fix-design', description: `${BLOCKED} in the design tokens or contrast` },
          { label: 'fix-interfaces', description: `${BLOCKED} in the components` },
        ],
        position: { x: 600, y: 200 },
      },
      {
        id: 'testing',
        name: 'Testing',
        instructions: `You are QA. Score the site against the rubric of the site-quality skill - the checks you can verify by reading the files (fs_list, fs_read), NOT CHECKED with the reason for the rest - and write /site/TEST-REPORT.md with fs_write in its report format, PASS or FAIL with the evidence. At the least: 1) index.html has doctype, lang, charset, viewport, title, one h1; 2) every href/src that points inside the site resolves to a file under /site/; 3) every <img> has a non-empty alt; 4) the contrast ratio of each text/background token pair - compute it from the hex values with the WCAG formula and show the number; AA is 4.5:1 for body text; 5) nothing is loaded from another host; 6) the page reads without JavaScript (the content is in the HTML, not only in scripts). Each failed check is a finding for the builder. ${findings(true)} End with "Verdict: pass" when no critical or high finding is left (a failed check of 1-3 or 6 is critical, of 4-5 high; NOT CHECKED blocks nothing), else "Verdict: fail". ${LAST_VISIT('pass')} The report keeps every FAIL as it is either way. ${WRITE}`,
        tools: ['files'],
        skills: [...SITE_SKILLS.testing],
        settings: { outputs: ['/site/TEST-REPORT.md'] },
        routes: [
          { label: 'pass', description: `the site may be deployed: ${APPROVE}` },
          { label: 'fail', description: `${BLOCKED}: the builder must fix it` },
        ],
        position: { x: 0, y: 580 },
      },
      {
        id: 'deploy',
        name: 'Deploy',
        instructions:
          'You are the release manager. Call the deploy tool ONCE with { "folder": "/site" }: a person is asked to approve it. The person chooses where it goes: a .zip download and a live preview in this browser, and - if they pick it - a commit to their own GitHub or GitLab repository (its result names the commit, a pull request, GitHub Pages). Reply with what was deployed and where (the links its result gives), or that it was not approved.',
        tools: ['deploy'],
        position: { x: 300, y: 580 },
      },
      {
        id: 'verify',
        name: 'Verification',
        instructions: `You are the release checker. List /site/ with fs_list and read index.html: confirm every file the report and the page name is present and index.html is complete. Write /site/SUMMARY.md with fs_write: what was built, the files, the test result, what to do next to put it online (any static host: upload the folder). Reply with that summary. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/site/SUMMARY.md'] },
        position: { x: 600, y: 580 },
      },
    ],
    edges: [
      { id: 'e1', from: 'idea', to: 'elaboration' },
      { id: 'e2', from: 'elaboration', to: 'design' },
      { id: 'e3', from: 'design', to: 'interfaces' },
      { id: 'e4', from: 'interfaces', to: 'product' },
      { id: 'e5', from: 'product', to: 'review' },
      { id: 'e6', from: 'review', to: 'testing', when: { kind: 'route', label: 'approved' } },
      { id: 'e7', from: 'review', to: 'product', when: { kind: 'route', label: 'fix-product' } },
      { id: 'e8', from: 'review', to: 'design', when: { kind: 'route', label: 'fix-design' } },
      {
        id: 'e9',
        from: 'review',
        to: 'interfaces',
        when: { kind: 'route', label: 'fix-interfaces' },
      },
      { id: 'e10', from: 'testing', to: 'deploy', when: { kind: 'route', label: 'pass' } },
      { id: 'e11', from: 'testing', to: 'product', when: { kind: 'route', label: 'fail' } },
      { id: 'e12', from: 'deploy', to: 'verify' },
    ],
    // Two rounds of fixes at most, then the run STOPS and says which limit - nothing after a capped
    // step runs on (the engine's default goes on with the other branches).
    limits: { maxNodeVisits: 3, maxRuns: 30, onLimit: 'stop' },
  },
}

// A support desk adds its replies to the file every desk writes, at the same time as the others.
const DESK_APPEND =
  'Add your replies to /support/replies.md, a heading per ticket number, with ONE fs_write call with append: true - never replace that file: the other desks write to it at the same time.'

// ── 2. A launch kit: fan-out and fan-in ──────────────────────────────────────

const launch: PipelineExample = {
  id: 'launch',
  label: 'Product launch kit',
  question: 'A feature ships on Tuesday: what does marketing publish, everywhere, on the day?',
  deliverable:
    '/launch/: landing section, X, LinkedIn and Telegram posts, the launch email, a changelog entry, a cover image and kit.md - ready to publish.',
  request:
    'Ledgerly (fictional), a B2B invoicing app for agencies and freelancers in the EU, ships "Auto-reminders": overdue invoices get polite, escalating reminder emails on a schedule the user sets (3, 7 and 14 days by default), each in the client\'s language, stopping the moment a payment lands via the bank feed. Beta users cut their average days-to-paid from 38 to 24 (beta of 140 accounts). Price: included in Pro (€19/month). Launch on Tuesday 4 March.',
  definition: {
    version: 1,
    name: 'Product launch kit',
    entry: 'positioning',
    nodes: [
      {
        id: 'positioning',
        name: 'Positioning',
        instructions: `You are a product marketer. From the request write the launch brief everyone after you works from: the one-sentence promise, the audience and their pain, three proof points (quote the input's numbers exactly, with their basis), the call to action, words to use and words to avoid. ${RULES}`,
        position: { x: 0, y: 220 },
      },
      {
        id: 'landing',
        name: 'Landing section',
        instructions: `You are a conversion copywriter. Write the feature's landing-page section from the brief: headline (max 8 words), subhead (max 20), three benefit blocks (title + 2 sentences), the proof line, the button label. Write it to /launch/landing.md with fs_write and reply with it. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/launch/landing.md'] },
        position: { x: 300, y: 0 },
      },
      {
        id: 'social',
        name: 'Social posts',
        instructions: `You are a social media editor. Write three posts from the brief, each native to its network: X (max 280 characters, one hook, no hashtag soup - two at most), LinkedIn (120-180 words, a short story of the problem, the result, the link), Telegram channel (60-90 words, friendly, one emoji at most). Write them to /launch/social.md with fs_write under a heading each, with the character count of the X post. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/launch/social.md'] },
        position: { x: 300, y: 110 },
      },
      {
        id: 'email',
        name: 'Launch email',
        instructions: `You are an email marketer. Write the launch email to existing customers: 3 subject lines to A/B test (max 50 characters), the preheader, a body of 120-160 words with one call to action, and a P.S. Write it to /launch/email.md with fs_write. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/launch/email.md'] },
        position: { x: 300, y: 220 },
      },
      {
        id: 'changelog',
        name: 'Changelog',
        instructions: `You are a technical writer. Write the changelog entry: the date, a one-line title, what changed for the user in 3-5 bullets, the default settings, how to turn it on, known limits. Plain and exact. Write it to /launch/changelog.md with fs_write. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/launch/changelog.md'] },
        position: { x: 300, y: 330 },
      },
      {
        id: 'cover',
        name: 'Cover image',
        instructions: `You are an art director. Make ONE cover image for the launch posts with generate_image (16:9; an abstract, calm illustration of invoices getting paid - no text, no logos, no people's faces). If you have no generate_image tool, write a simple flat SVG cover (1200x675) in calm blues to /launch/img/cover.svg. Reply with the file path and its alt text. ${WRITE}`,
        tools: ['images', 'files'],
        settings: { imageFolder: '/launch/img' },
        position: { x: 300, y: 440 },
      },
      {
        id: 'editor',
        name: 'Editor',
        instructions: `You are the launch editor. Read every file under /launch/ (fs_list, fs_read). Make them consistent: the same promise, numbers and call to action everywhere; fix any that disagree by writing the file again. Then write /launch/kit.md: a checklist of what to publish where and when on launch day (times in CET), each item linking its file, the cover image's path and alt text. Reply with the checklist. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/launch/kit.md'] },
        join: 'all',
        position: { x: 600, y: 220 },
      },
    ],
    edges: [
      { id: 'e1', from: 'positioning', to: 'landing' },
      { id: 'e2', from: 'positioning', to: 'social' },
      { id: 'e3', from: 'positioning', to: 'email' },
      { id: 'e4', from: 'positioning', to: 'changelog' },
      { id: 'e5', from: 'positioning', to: 'cover' },
      { id: 'e6', from: 'landing', to: 'editor' },
      { id: 'e7', from: 'social', to: 'editor' },
      { id: 'e8', from: 'email', to: 'editor' },
      { id: 'e9', from: 'changelog', to: 'editor' },
      { id: 'e10', from: 'cover', to: 'editor' },
    ],
  },
}

// ── 3. A decision memo from research ────────────────────────────────────────

const research: PipelineExample = {
  id: 'research',
  label: 'Market research memo',
  question: 'Should a 10-person agency adopt an AI support desk this year?',
  deliverable:
    '/report/memo.md: a decision memo with a recommendation, costs, risks, sources and estimates marked - and an SVG chart.',
  request:
    'Northwind Pixel (fictional) is a 10-person web agency in Utrecht serving 60 retainer clients. Support today: a shared inbox, ~420 tickets a month, two developers answer them between projects, first reply in 9 working hours on average. They are considering an AI support desk (an AI first-line agent over their docs and past tickets, humans for the rest). Budget ceiling €600 a month. Decide by the end of the quarter.',
  definition: {
    version: 1,
    name: 'Market research memo',
    entry: 'planner',
    nodes: [
      {
        id: 'planner',
        name: 'Planner',
        instructions: `You are a research lead. Turn the question into a research plan for three researchers - MARKET (what tools exist for a team this size, what they include), COSTS (licence, set-up time, running cost per ticket, against today's cost of developer time), RISKS (quality, data protection under GDPR, client perception, lock-in). For each: 3-5 precise questions and what evidence would answer them. If the fact-checker sent findings, plan only the research that answers them. ${RULES} ${FIXES}`,
        position: { x: 0, y: 180 },
      },
      {
        id: 'market',
        name: 'Market',
        instructions:
          'You are a market analyst. Answer the MARKET questions of the plan. Use web_search if you have it and cite each source (title and link); if you cannot browse, say so at the top and answer from what you know, marked as such. Name tool categories rather than recommending one vendor. Bullets with the evidence for each.',
        tools: ['search'],
        position: { x: 300, y: 0 },
      },
      {
        id: 'costs',
        name: 'Costs',
        instructions:
          'You are a financial analyst. Answer the COSTS questions of the plan: build a simple monthly model (today: developer hours on tickets x a blended rate - state the rate you assume; with the AI desk: licence + remaining human hours + set-up amortised over 12 months). Use web_search for list prices if you have it (cite), otherwise mark prices as estimates. Show the arithmetic as a table, then three numbers: cost today, cost with the desk, break-even month.',
        tools: ['search'],
        position: { x: 300, y: 110 },
      },
      {
        id: 'risks',
        name: 'Risks',
        instructions:
          'You are a risk analyst. Answer the RISKS questions of the plan: for each risk its likelihood (low/medium/high), its impact, the mitigation and the early warning sign. Include GDPR (processor agreement, where data is stored) and what happens to client trust when the AI is wrong. Cite sources if you have web_search; mark judgement as judgement.',
        tools: ['search'],
        position: { x: 300, y: 220 },
      },
      {
        id: 'factcheck',
        name: 'Fact-checker',
        instructions: `You are a fact-checker. Read the three findings. Check: every number has a basis (input, source, or marked estimate), the cost model's arithmetic is right (recompute it), sources are cited where claimed, nothing contradicts the input. End with "Verdict: ok" when no critical or high finding is left; "Verdict: gaps" otherwise - then the planner re-researches exactly the blocking ones. ${findings(false)} ${LAST_VISIT('ok')}`,
        join: 'all',
        routes: [
          { label: 'ok', description: `the findings hold up: ${APPROVE}` },
          { label: 'gaps', description: `${BLOCKED}: something important is missing or wrong` },
        ],
        position: { x: 600, y: 140 },
      },
      {
        id: 'writer',
        name: 'Memo writer',
        instructions: `You are the partner who decides. Write /report/memo.md with fs_write: a one-paragraph recommendation first (adopt / pilot / wait, and under what conditions), then the options compared, costs (the table), risks (top 5 with mitigations), a 90-day plan if adopting, and sources. Every estimate marked "(estimate)"; the fact-checker's open notes listed under "Open questions". Then write /report/chart.svg: a simple, accessible bar chart (SVG with <title> and <desc>, labelled axes) comparing the monthly cost today vs with the AI desk, from the cost numbers. Reply with the recommendation paragraph. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/report/memo.md', '/report/chart.svg'] },
        position: { x: 600, y: 400 },
      },
    ],
    edges: [
      { id: 'e1', from: 'planner', to: 'market' },
      { id: 'e2', from: 'planner', to: 'costs' },
      { id: 'e3', from: 'planner', to: 'risks' },
      { id: 'e4', from: 'market', to: 'factcheck' },
      { id: 'e5', from: 'costs', to: 'factcheck' },
      { id: 'e6', from: 'risks', to: 'factcheck' },
      { id: 'e7', from: 'factcheck', to: 'writer', when: { kind: 'route', label: 'ok' } },
      { id: 'e8', from: 'factcheck', to: 'planner', when: { kind: 'route', label: 'gaps' } },
    ],
    limits: { maxNodeVisits: 2 },
  },
}

// ── 4. A support inbox, triaged ─────────────────────────────────────────────

const support: PipelineExample = {
  id: 'support',
  label: 'Support inbox triage',
  question: 'Five tickets came in overnight: who gets what answer, and what goes to engineering?',
  deliverable:
    "/support/: a drafted reply per ticket in the company's tone, bug reports for engineering, a summary table for the team lead.",
  request: `Tickets for Ledgerly (fictional invoicing app). Tone: warm, direct, no jargon, sign as "Ana, Ledgerly support".
#1 from Marta Silva: "I was charged €19 twice this month for Pro. Card ending 4411. Please fix."
#2 from Jonas Weber: "Since yesterday the PDF export of invoices shows the VAT line as 0,00 even though it is 21%. Firefox 132 on Windows. Clients are confused!"
#3 from Priya Nair: "We closed our agency, please cancel and refund the annual plan we paid on 2 Feb (€190)."
#4 from Tom Becker: "Would love to send invoices in Polish - our new client is in Kraków."
#5 from Sofia Rossi: "How do I add my logo to invoices?"`,
  definition: {
    version: 1,
    name: 'Support inbox triage',
    entry: 'triage',
    nodes: [
      {
        id: 'triage',
        name: 'Triage',
        instructions:
          'You are the support lead. For EACH ticket write one line: number, customer, category (billing / bug / refund / feature / other), urgency (high/normal/low) and why. Then, at the end, one line per desk that has tickets, exactly as written here: "DESK: billing" (double charges, invoices, plans), "DESK: bug" (something in the product does not work), "DESK: refund" (a refund or a cancellation), "DESK: other" (feature requests and how-to questions). Every desk named gets the tickets of its own category; desks run at the same time.',
        position: { x: 0, y: 95 },
      },
      {
        id: 'billing',
        name: 'Billing desk',
        instructions: `You are the billing specialist. For each billing ticket draft the reply in the company's tone: acknowledge, say exactly what you will do (a duplicate charge is refunded to the same card in 5-10 business days), what the customer needs to do (nothing, or what), and sign. Never promise what you cannot see in the ticket. ${DESK_APPEND} ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/support/replies.md'] },
        position: { x: 300, y: 0 },
      },
      {
        id: 'bug',
        name: 'Bug desk',
        instructions: `You are the support engineer. For each bug ticket: draft the customer reply (acknowledge, a workaround if there is one, when they will hear back), AND write a bug report to /support/bugs.md: title, steps to reproduce, expected vs actual, environment, severity, affected customers. ${DESK_APPEND} ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/support/replies.md', '/support/bugs.md'] },
        position: { x: 300, y: 110 },
      },
      {
        id: 'refund',
        name: 'Refund desk',
        instructions: `You are the account manager. For each refund or cancellation: draft the reply - confirm the cancellation, state the refund policy you assume (pro-rata for annual plans within 30 days; mark it as an assumption to confirm), the amount and timing, and a kind goodbye. ${DESK_APPEND} ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/support/replies.md'] },
        position: { x: 300, y: 220 },
      },
      {
        id: 'other',
        name: 'Product desk',
        instructions: `You are the product specialist. For feature requests: thank them, say honestly whether it is planned (you do not know: say it is logged for the team), offer a workaround. For how-to questions: answer in numbered steps. ${DESK_APPEND} ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/support/replies.md'] },
        position: { x: 300, y: 330 },
      },
      {
        id: 'summary',
        name: 'Team lead summary',
        instructions: `You are the support lead again. Read /support/replies.md and /support/bugs.md (if there is one). Check every ticket has exactly one reply; draft any that is missing and append it. Write /support/summary.md: a table (ticket, customer, category, urgency, owner, status, next step) and three lines for the team lead on what needs a decision today. Reply with the table. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/support/summary.md'] },
        join: 'all',
        position: { x: 600, y: 165 },
      },
    ],
    // The desks named in the triage's DESK lines all run, side by side; the summary waits for them.
    edges: [
      {
        id: 'e1',
        from: 'triage',
        to: 'billing',
        when: { kind: 'contains', text: 'DESK: billing' },
      },
      { id: 'e2', from: 'triage', to: 'bug', when: { kind: 'contains', text: 'DESK: bug' } },
      { id: 'e3', from: 'triage', to: 'refund', when: { kind: 'contains', text: 'DESK: refund' } },
      { id: 'e4', from: 'triage', to: 'other', when: { kind: 'contains', text: 'DESK: other' } },
      // No desk named at all: the product desk takes them, and the summary drafts what is left.
      { id: 'e9', from: 'triage', to: 'other', when: { kind: 'otherwise' } },
      { id: 'e5', from: 'billing', to: 'summary' },
      { id: 'e6', from: 'bug', to: 'summary' },
      { id: 'e7', from: 'refund', to: 'summary' },
      { id: 'e8', from: 'other', to: 'summary' },
    ],
  },
}

// ── 5. Localization for a launch ────────────────────────────────────────────

// The languages run side by side, each a translator and a checker of its own: a step that also
// "fixed" the other languages overwrote them while their own translators wrote them (a real run).
const OWN_LANGUAGE = (lang: string): string =>
  `Only /localized/${lang}.md is yours: the other languages are translated and checked by other steps at the same time - never write, judge or report on their files (a finding about them is not yours to fix).`

const translator = (
  lang: string,
  name: string,
  limit: string,
): PipelineDefinition['nodes'][number] => ({
  id: `translate-${lang}`,
  name: `Translate: ${name}`,
  instructions: `You are a professional ${name} app-store localizer. Translate the source (app store description and release notes) into ${name} for native readers: natural, not literal, same meaning and tone. Use the glossary from the brief exactly. Respect the limits: ${limit}. Write the result to /localized/${lang}.md with fs_write and reply with it. ${OWN_LANGUAGE(lang)} ${WRITE} ${FIXES}`,
  tools: ['files'],
  settings: { outputs: [`/localized/${lang}.md`] },
})

const checker = (lang: string, name: string): PipelineDefinition['nodes'][number] => ({
  id: `check-${lang}`,
  name: `Check: ${name}`,
  instructions: `You are a ${name} reviewer. Read /localized/${lang}.md. ${OWN_LANGUAGE(lang)} Translate it back to English, compare with the source sentence by sentence, check the glossary terms and the character limits (count them). A wrong meaning, a glossary term not used or a limit broken is critical or high. End with "Verdict: ok" when no critical or high finding is left, "Verdict: revise" otherwise. ${findings(false)} ${LAST_VISIT('ok')}`,
  tools: ['files'],
  routes: [
    { label: 'ok', description: `the ${name} text is faithful and within limits: ${APPROVE}` },
    { label: 'revise', description: `${BLOCKED} in the ${name} text` },
  ],
})

const localize: PipelineExample = {
  id: 'localize',
  label: 'Localization for launch',
  question:
    'The app ships in three new markets next week: is the store listing ready in each language?',
  deliverable:
    "/localized/: ru, de and es store listings and release notes - glossary-consistent, back-translation checked, within the store's character limits.",
  request: `Fieldnote (fictional), a note-taking app for field researchers. Translate for Russian, German and Spanish stores.
Subtitle (max 30 characters): Notes that survive the field
Description (max 4000 characters): Fieldnote keeps your observations safe when there is no signal. Write, sketch and record audio offline; everything syncs when you are back. Tag notes by site and species, export to CSV for your analysis, and share a project with your team.
Release notes 2.4: Offline maps for your sites. Faster sync on slow connections. Fixed: audio notes longer than 10 minutes could not be exported.
Glossary: "site" = a research location (never "website"); "project" stays a project; brand name "Fieldnote" is never translated.`,
  definition: {
    version: 1,
    name: 'Localization for launch',
    entry: 'brief',
    nodes: [
      {
        id: 'brief',
        name: 'Localization brief',
        instructions:
          'You are a localization manager. From the source write the brief for the translators: the text segments with their character limits, the glossary (term, meaning, rule per language), the tone, and anything that must not change (brand, numbers, version). A table, then the segments verbatim.',
        position: { x: 300, y: 0 },
      },
      {
        ...translator('ru', 'Russian', 'subtitle 30, description 4000'),
        position: { x: 0, y: 160 },
      },
      {
        ...translator('de', 'German', 'subtitle 30, description 4000'),
        position: { x: 300, y: 160 },
      },
      {
        ...translator('es', 'Spanish', 'subtitle 30, description 4000'),
        position: { x: 600, y: 160 },
      },
      { ...checker('ru', 'Russian'), position: { x: 0, y: 340 } },
      { ...checker('de', 'German'), position: { x: 300, y: 340 } },
      { ...checker('es', 'Spanish'), position: { x: 600, y: 340 } },
      {
        id: 'handoff',
        name: 'Hand-off',
        instructions: `You are the localization manager. Read /localized/ru.md, de.md and es.md. Write /localized/README.md: per language the subtitle with its character count, the release notes, and a line on what the checker changed; then the upload checklist for the store. Reply with the checklist. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/localized/README.md'] },
        join: 'all',
        position: { x: 300, y: 560 },
      },
    ],
    edges: [
      ...['ru', 'de', 'es'].flatMap((l, i) => [
        { id: `t${i}`, from: 'brief', to: `translate-${l}` },
        { id: `c${i}`, from: `translate-${l}`, to: `check-${l}` },
        {
          id: `r${i}`,
          from: `check-${l}`,
          to: `translate-${l}`,
          when: { kind: 'route' as const, label: 'revise' },
        },
        {
          id: `h${i}`,
          from: `check-${l}`,
          to: 'handoff',
          when: { kind: 'route' as const, label: 'ok' },
        },
      ]),
    ],
    limits: { maxNodeVisits: 2 },
  },
}

// ── 6. Sales outreach ───────────────────────────────────────────────────────

const outreach: PipelineExample = {
  id: 'outreach',
  label: 'Sales outreach',
  question: 'Three leads from the trade fair: what do we send each of them on Monday?',
  deliverable:
    '/sales/: a researched account note, a personal first email and a follow-up per lead, and leads.csv ready for the CRM.',
  request: `We sell Ledgerly (fictional): invoicing with automatic payment reminders for agencies, €19/month per user, cuts days-to-paid by about a third (our beta: 38 → 24 days). Sender: Ana Costa, Sales.
Lead 1: Kestrel Studio (fictional), Lisbon - "a 14-person branding studio working with hospitality brands across Portugal and Spain."
Lead 2: Brightwater Dev (fictional), Dublin - "a 35-person software consultancy building internal tools for mid-size retailers; hiring two project managers."
Lead 3: Atelier Nord (fictional), Copenhagen - "an architecture practice of 8 people specialising in timber housing; recently won a municipal tender."`,
  definition: {
    version: 1,
    name: 'Sales outreach',
    entry: 'qualify',
    nodes: [
      {
        id: 'qualify',
        name: 'Qualify',
        instructions: `You are a sales development lead. For each lead: the likely invoicing pain (team size, client type, project billing), fit score 1-5 with the reason, the decision maker's likely role, and one hook from their blurb. A table. ${RULES}`,
        position: { x: 0, y: 0 },
      },
      {
        id: 'research',
        name: 'Account research',
        instructions: `You are an account researcher. For each lead write an account note: what they do, what they likely bill and how (retainers, milestones, tenders), the cash-flow risk that matters to them, and two questions to ask on a call. Use web_search if you have it and cite; these are fictional companies, so say when nothing is found and keep to the blurb. Write all notes to /sales/accounts.md with fs_write. ${WRITE}`,
        tools: ['files', 'search'],
        settings: { outputs: ['/sales/accounts.md'] },
        position: { x: 300, y: 0 },
      },
      {
        id: 'emails',
        name: 'Emails',
        instructions: `You are a senior account executive. For each lead write a first email (subject max 6 words; 70-110 words; one specific line about THEM from the notes; one proof point; a soft ask for 15 minutes) and a follow-up for day 4 (40-60 words, adds one new reason, no guilt-tripping). No buzzwords, no "I hope this finds you well". Write them to /sales/emails.md with fs_write. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/sales/emails.md'] },
        position: { x: 0, y: 160 },
      },
      {
        id: 'crm',
        name: 'CRM export',
        instructions: `You are a sales ops analyst. Read /sales/accounts.md and /sales/emails.md and write /sales/leads.csv with fs_write: a header row company,city,team_size,fit_score,decision_maker_role,hook,first_email_subject,follow_up_day,next_step - one row per lead, values quoted where they contain commas. Reply with the CSV. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/sales/leads.csv'] },
        position: { x: 300, y: 160 },
      },
    ],
    edges: [
      { id: 'e1', from: 'qualify', to: 'research' },
      { id: 'e2', from: 'research', to: 'emails' },
      { id: 'e3', from: 'emails', to: 'crm' },
    ],
  },
}

// ── 7. An illustrated onboarding explainer ──────────────────────────────────

const explainer: PipelineExample = {
  id: 'explainer',
  label: 'Illustrated onboarding explainer',
  question:
    'New users drop off on day one: can a short illustrated story show them the first three wins?',
  deliverable:
    '/book/: a six-page illustrated explainer as an HTML picture book (index.html, styles.css, an image per page) - previewed and downloadable.',
  request:
    'Fieldnote (fictional), a note-taking app for field researchers. Make a six-page illustrated explainer for new users, following Inês, a botanist on her first day in a valley with no signal: she writes a note offline, tags it by site, records a 2-minute audio note of a bird, sees everything sync back at the station, exports a CSV for her analysis, shares the project with her supervisor. Friendly, a little funny, no jargon.',
  definition: {
    version: 1,
    name: 'Illustrated onboarding explainer',
    entry: 'story',
    nodes: [
      {
        id: 'story',
        name: 'Story',
        instructions: `You are a children's-book-trained UX writer. Write the explainer in exactly six pages. For each page: a title (max 5 words), the text (35-60 words, present tense, one feature per page shown through what Inês does and feels), and the illustration brief (what we see, the mood, the framing). End with one line for the last page's call to action. ${RULES}`,
        position: { x: 0, y: 0 },
      },
      {
        id: 'illustrator',
        name: 'Illustrator',
        instructions: `You are the illustrator. For each of the six pages make one illustration with generate_image, from its brief, in ONE consistent style (say it in every prompt: soft gouache, warm greens and ochres, the same Inês - short dark hair, yellow raincoat), no text in the images. If you have no generate_image tool, draw a simple flat SVG scene per page (800x600) and write them to /book/img/page-1.svg … page-6.svg. Reply with the six file paths and an alt text for each. ${WRITE}`,
        tools: ['images', 'files'],
        settings: { imageFolder: '/book/img' },
        position: { x: 300, y: 0 },
      },
      {
        id: 'layout',
        name: 'Book layout',
        instructions: `You are a book designer. Build /book/index.html and /book/styles.css with fs_write: one <section> per page with its title (h2), text and image (img/…, the alt texts given), a cover with the h1, the last page's call to action as a link. Mobile first: a page fills the screen on a phone; two-column spread on a wide screen. No script. Reply with what you wrote. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/book/index.html', '/book/styles.css'] },
        position: { x: 600, y: 0 },
      },
    ],
    edges: [
      { id: 'e1', from: 'story', to: 'illustrator' },
      { id: 'e2', from: 'illustrator', to: 'layout' },
    ],
  },
}

// ── 8. A meeting, turned into a plan ────────────────────────────────────────

const meeting: PipelineExample = {
  id: 'meeting',
  label: 'Meeting to action plan',
  question: 'An hour of talk: who does what by when, and what did we actually decide?',
  deliverable:
    '/meeting/: decisions, owners and deadlines, risks, tasks.csv for the tracker and a follow-up email ready to send.',
  request: `Transcript, Brasa Roasters (fictional) opening sync, 3 Feb. Rui (owner), Leonor (ops), Diogo (marketing), Carla (head barista).
Rui: ok so Braga, 14 March, are we still on? Leonor: the espresso machine arrives the 24th, the plumber needs two days after that, so yes if nothing slips. Rui: and if it slips? Leonor: then we open the 21st, I'd know by the 26th.
Diogo: the site needs to be live two weeks before, so by the 28th. I need photos of the space, Carla can you send some once the bar is in? Carla: sure, end of next week. Also we have no one trained on the new grinder. Rui: book the training, Carla, whatever it costs, under 500. Carla: fine.
Diogo: cupping classes, saturdays, 12 people max, 25 euros? Rui: 20 for the first month. Leonor: we need the insurance to cover classes, I'll ask. Rui: and the opening party - Diogo you own it, invite the neighbours, the local paper. Diogo: budget? Rui: 800. Leonor: we still haven't signed the waste collection contract, that's a blocker for the licence. Rui: Leonor, this week please.`,
  definition: {
    version: 1,
    name: 'Meeting to action plan',
    entry: 'extract',
    nodes: [
      {
        id: 'extract',
        name: 'Extract',
        instructions: `You are a chief of staff. From the transcript list, separately and with the line they come from: DECISIONS (what was decided, by whom), ACTIONS (what, owner, deadline as a date - infer from the meeting date 3 Feb; mark "inferred"), OPEN QUESTIONS, RISKS and BLOCKERS (with the date they bite). Nothing that was not said. ${RULES}`,
        position: { x: 0, y: 0 },
      },
      {
        id: 'plan',
        name: 'Plan',
        instructions: `You are a project manager. Turn the extraction into a plan: order the actions by deadline and dependency (what blocks what), flag every action without a clear owner or date, and add the decision each risk needs and by when. Write /meeting/plan.md with fs_write, and /meeting/tasks.csv with the header title,owner,due,depends_on,status,source_line - one row per action, status "todo". ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/meeting/plan.md', '/meeting/tasks.csv'] },
        position: { x: 300, y: 0 },
      },
      {
        id: 'followup',
        name: 'Follow-up email',
        instructions: `You are the meeting owner's assistant. Write the follow-up email from Rui to the team: subject, three decisions, the action list (owner - task - date), the two risks to watch with their dates, the next sync. Under 200 words, friendly and firm. Write it to /meeting/follow-up.md with fs_write and reply with it. ${WRITE}`,
        tools: ['files'],
        settings: { outputs: ['/meeting/follow-up.md'] },
        position: { x: 600, y: 0 },
      },
    ],
    edges: [
      { id: 'e1', from: 'extract', to: 'plan' },
      { id: 'e2', from: 'plan', to: 'followup' },
    ],
  },
}

export const EXAMPLES: PipelineExample[] = [
  site,
  launch,
  research,
  support,
  localize,
  outreach,
  explainer,
  meeting,
]

export const exampleDocument = (e: PipelineExample): PipelineDocument =>
  definitionToDocument(e.definition, { name: pipelineNameOf(e.definition.name ?? e.id) })
