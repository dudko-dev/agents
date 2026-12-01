// The Studio's built-in skills: what a model that builds a small static site (HTML, CSS, vanilla
// web components, no build step) has to know so it does not ship junk design. Distilled - not
// copied - from the author's own Claude Code skills (landing-page-design, design-to-motion,
// website-best-practices, qa-accessibility-testing, qa-nonfunctional-testing:
// https://github.com/siarheidudko/claude/tree/main/skills), which are written for an agent with a
// shell, Playwright and Lighthouse. These are for a model in the browser that only writes files.
//
// Built in and read-only: the Skills panel lists them, a person duplicates one to edit it, and that
// copy (marked `copyOf`) then replaces it for every node that names it; Reset removes the copy.
import type { Skill } from '@dudko.dev/agent-web'

const designSystem: Skill = {
  name: 'site-design-system',
  description:
    'Design tokens for a static site: CSS custom properties on :root by semantic role (colour, type scale, spacing, radius, shadow, motion), light and dark themes, contrast-checked pairs, and the rule that nothing on the page uses a raw value.',
  content: `# Site design system

Every visual value on the site comes from tokens in /site/tokens.css. The page, the components and
styles.css use var(--…) only. A raw hex, px size or font-family outside tokens.css is a bug.

## 1. Semantic roles, not primitives
Name tokens by what they are for, never by what they look like:
- Colour roles: --color-bg, --color-surface, --color-surface-2, --color-text, --color-text-muted,
  --color-border, --color-accent, --color-on-accent (text on the accent), --color-focus,
  --color-success, --color-danger.
- Optional primitives (--brown-900, --copper-500) may exist, but only tokens.css uses them; every
  other file uses the roles.
- Brand colours from the request become the accent and the dark surface; do not invent a rainbow.
  One accent, used for the primary action and a few highlights, not for everything.

## 2. Contrast is part of the token
Next to each text/background pair, write its WCAG ratio in a comment, computed from the hex values:
\`/* text on bg 12.6:1 */\`. Required: 4.5:1 for body text and muted text, 3:1 for large text
(24px+, or 18.66px bold), for borders of controls, icons and the focus ring. Check accent text on
bg AND on-accent text on accent. If a pair fails, change the token, not the page.

## 3. Light and dark
Define the light theme on :root and the dark one in
\`@media (prefers-color-scheme: dark) { :root { … } }\` - the same role names, new values, every
pair re-checked. Add \`color-scheme: light dark;\` on :root so form controls and scrollbars follow.
Dark is not inverted light: lift surfaces in steps (bg < surface < surface-2), soften pure white
text slightly, keep the accent's hue but check its contrast again.

## 4. Type
- Families by role: --font-body and --font-display (and --font-mono only for code or figures).
  A system stack is the safe default: \`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif\`.
  At most two families on the site. No webfont from another host.
- A modular scale, fluid with clamp(), from --step--1 (small print) to --step-5 (the h1):
  ratio 1.2 on phones, about 1.25-1.333 on wide screens. Example:
  \`--step-0: clamp(1rem, 0.95rem + 0.25vw, 1.125rem);\`
- Line heights by size: ~1.5-1.6 for body, ~1.1-1.2 for display. Weights: 400 body, 600-700
  headings; never 900 or a faux bold.
- Sentence case for headings and buttons. No italic body text.

## 5. Spacing, size, radius, depth
- Spacing scale (4px base): --space-1 4px, --space-2 8px, --space-3 12px, --space-4 16px,
  --space-5 24px, --space-6 32px, --space-7 48px, --space-8 64px, --space-9 96px. Nothing in
  between. Sections use the large end, the inside of a card the small end; related things sit
  closer than unrelated ones.
- Containers: --container (about 72rem) and --measure (65ch for prose).
- Radius scale: --radius-1 4px, --radius-2 8px, --radius-3 16px, --radius-pill 999px. One card
  style per section.
- Nested radius: a shape inside another with a gap under 32px takes
  inner radius = outer radius - gap (the nearest token); 2px or less means square corners.
  A 16px card with 8px of padding gives its inner image 8px.
- Shadows: --shadow-1 and --shadow-2, soft and low; in dark mode prefer a border or a lighter
  surface to a shadow.
- Motion tokens live here too: --dur-fast 150ms, --dur 300ms, --dur-slow 700ms,
  --ease-out cubic-bezier(0.22, 1, 0.36, 1), --ease-in-out cubic-bezier(0.65, 0, 0.35, 1).

## 6. Surfaces and brand
Backgrounds are flat colours. One gradient at most on the whole site, only where the brand calls
for it. Borders go all the way round a card or not at all. Brand rules from the request beat
taste: where they say an accent or a signature element appears, it appears exactly there.

## 7. guidelines.md
Write /site/guidelines.md next to the tokens in 15 lines or fewer: the roles and when to use each,
the scale, three do's and three don'ts (e.g. "don't put muted text on surface-2: 3.9:1").

## Self-check before you reply
- [ ] Every colour, size, space, radius, shadow and duration outside tokens.css is a var(--…).
- [ ] Every text/background pair has its ratio in a comment, and each passes.
- [ ] Both themes define every role.
- [ ] No more than two font families, no font from another host.
- [ ] Nested shapes follow the radius rule.`,
}

const layout: Skill = {
  name: 'site-layout-responsive',
  description:
    'Mobile-first responsive layout for a static page: no sideways scroll at 320px, containers and CSS grid, a few content-driven breakpoints, a 60-75ch measure, balanced headings, 44px touch targets, safe areas, and images that never shift the layout.',
  content: `# Responsive layout

Build the phone layout first, then add room for wider screens. The page must work from 320px to
1920px wide with no horizontal scrolling and nothing cut off.

## 1. The base
\`\`\`css
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; min-height: 100dvh; overflow-wrap: anywhere; }
img, svg, video { display: block; max-width: 100%; height: auto; }
\`\`\`
- Never give a block a fixed width in px. Use max-width, min(), clamp() and percentages.
- Long words, URLs and emails wrap (overflow-wrap) instead of widening the page.
- Test in your head at 320px: the header, the hero, every grid, every table, the footer.

## 2. Containers and grid
- One container: \`width: min(100% - 2 * var(--space-4), var(--container)); margin-inline: auto;\`
  The side gutter is at least 16px on a phone.
- Lay out with CSS grid and flexbox, with gap - not margins between siblings.
- Card grids collapse by themselves:
  \`grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));\`
- Prefer \`flex-wrap: wrap\` to a breakpoint where it does the job.
- Breakpoints come from the content, not from devices: add one where the layout breaks, usually
  one or two (about 40rem and 64rem). Use min-width queries (mobile first). Container queries
  (\`@container\`) suit components that live in columns of different widths.

## 3. Reading
- Body copy runs 60-75 characters per line: \`max-width: var(--measure, 65ch)\`.
- The hero heading and its sub-heading share one capped width (about 20-24ch for the h1).
- \`text-wrap: balance\` on headings, \`text-wrap: pretty\` on paragraphs: no orphaned last word.
- Break hero lines where the thought breaks, never inside a phrase.
- Body text at least 16px on phones. Never shrink text to make it fit; let it wrap.

## 4. Touch and pointers
- Every link and button is at least 44x44px to tap (min-height, padding); small text links inside
  a paragraph are the exception, but keep 24px between separate targets.
- No hover-only information: what hover reveals is also reachable by tap and by keyboard.
- Inputs are 16px or larger so iOS does not zoom into them.

## 5. Navigation
- Up to five top-level links. On phones they either fit in one row or collapse behind a menu
  button (a real <button> with aria-expanded and aria-controls) that opens a full-width panel.
- The page reads and every link works without JavaScript: the menu degrades to a visible list.
- \`scroll-margin-top\` on section targets when the header is sticky, so anchors are not hidden.

## 6. Safe areas and viewport
- \`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\`;
  never disable zoom (no maximum-scale, no user-scalable=no).
- Fixed or sticky bars respect notches:
  \`padding-inline: max(var(--space-4), env(safe-area-inset-left));\` and the bottom inset.
- Use 100dvh / 100svh, not 100vh, for full-height sections (mobile URL bars).

## 7. Images and media
- Every <img> has width and height attributes (its intrinsic size), or the box has
  \`aspect-ratio\`; the layout never jumps as images load.
- \`object-fit: cover\` for cropped frames; keep the subject in the safe middle on phones.
- Different crops for phone and desktop through <picture> with media, when the art needs it.
- The hero image is not lazy; images further down get \`loading="lazy" decoding="async"\`.

## 8. Sections
- One idea per section, a clear heading, generous vertical rhythm (--space-7 to --space-9).
- On a phone, columns stack in reading order: the text before its image unless the image is the
  point. Do not reorder visually with \`order\` in a way that breaks the tab order.
- Tables scroll inside their own wrapper (\`overflow-x: auto\`) instead of widening the page.

## Self-check
- [ ] 320px: nothing scrolls sideways, nothing is cut off, the gutter is 16px or more.
- [ ] 768px and 1280px: line length stays under 75ch, the grid uses the room.
- [ ] Every tappable thing is 44px; zoom is allowed.
- [ ] Every image has width/height or an aspect-ratio.`,
}

const motion: Skill = {
  name: 'site-motion',
  description:
    'Restrained, accessible motion for a static page: transform and opacity only, token durations and easing curves, one scroll reveal per section via IntersectionObserver, a hero that never waits for JavaScript (LCP), and a full prefers-reduced-motion fallback.',
  content: `# Motion

Motion explains what changed and where to look. It is quiet, quick and optional: the page is
complete and readable with every animation removed.

## 1. What may move
- Animate only \`transform\` and \`opacity\` (and, sparingly, \`filter: blur()\` up to 14px).
  Never animate top, left, width, height, margin or box-shadow: they re-layout and jank.
- Durations and curves come from tokens (--dur-fast 150ms, --dur 300ms, --dur-slow 700ms;
  --ease-out cubic-bezier(0.22, 1, 0.36, 1) for entrances and movement,
  --ease-in-out cubic-bezier(0.65, 0, 0.35, 1) for things that travel and return).
- Never the browser defaults \`ease\`, \`ease-in-out\` or \`linear\` for movement. Linear is only for
  constant motion (a marquee, a progress shimmer).
- Hover and focus: colour and opacity changes at 200-300ms; a lift of at most 2-4px. Active
  state: \`transform: scale(0.98)\` or \`translateY(1px)\`.

## 2. Scroll reveal - once, per section
Sections rise a short distance (about 24-32px) and fade in as they enter the viewport, 600-800ms,
each section once. Children may stagger by 60-80ms in reading order inside a section, never
across the whole page. Text-only blocks (FAQ, pricing, testimonials) only fade or stay still.

\`\`\`html
<script type="module">
  const items = document.querySelectorAll('[data-reveal]')
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!still && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('js-reveal')
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) {
        e.target.classList.add('is-in'); io.unobserve(e.target)
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.15 })
    items.forEach((el) => io.observe(el))
  }
</script>
\`\`\`
\`\`\`css
.js-reveal [data-reveal] { opacity: 0; transform: translateY(var(--space-6)); }
.js-reveal [data-reveal].is-in { opacity: 1; transform: none;
  transition: opacity var(--dur-slow) var(--ease-out), transform var(--dur-slow) var(--ease-out); }
\`\`\`
The hidden state is applied only after the script ran (\`.js-reveal\`), so without JavaScript
everything is visible. Never use a raw scroll listener.

## 3. The hero and LCP
The largest thing above the fold (the hero image or the h1) is what Largest Contentful Paint
measures. An element at opacity 0 does not count, so a hero that fades in from 0 delays LCP by
its whole intro.
- Never hide the hero behind JavaScript, never \`data-reveal\` on the hero image or the h1.
- If the hero animates at all: a rise of a few px or a sharpen from a slight blur, starting
  visible, under about 1s in total, in CSS only.

## 4. Menus and components
- A mobile menu opens as a panel sliding or fading in (transform/opacity, --dur); its links may
  arrive one after another, 60ms apart, the whole sequence under 400ms.
- The menu icon morphs or crossfades; focus moves into the panel and back to the button on close.
- Accordions: animate the chevron (rotate) and the content's opacity; do not animate height.

## 5. Reduced motion is a full design, not an afterthought
\`\`\`css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important; transition-duration: 0.01ms !important;
    scroll-behavior: auto !important; }
}
\`\`\`
Under it, reveals show their final state, nothing slides, nothing loops; a colour or opacity change
may remain. Anything that moves for more than 5 seconds (a carousel, a marquee) has a pause
control even without the preference.

## 6. Never
- Parallax on text, scroll-jacking, smooth-scroll libraries, auto-playing carousels.
- Animations that block reading or clicking, or that run while the user types.
- Flashing more than 3 times a second.
- A library for what 15 lines of CSS and IntersectionObserver do.

## Self-check
- [ ] Only transform/opacity animate; every duration and curve is a token.
- [ ] The hero and h1 are visible in the first paint, without JavaScript.
- [ ] Each section reveals once; nothing replays on scroll back.
- [ ] prefers-reduced-motion removes all movement; the page is complete with JS off.`,
}

const copy: Skill = {
  name: 'site-copy-and-structure',
  description:
    'What a landing page says and in what order: one offer and one primary action, the hero building blocks, the section sequence, specific benefit-first copy with real-sounding fictional content, verb-first calls to action, and the words to never use.',
  content: `# Copy and page structure

A landing page has one job: one audience, one offer, one primary action. Everything on it either
moves the visitor toward that action or answers a doubt that stops them.

## 1. Above the fold (the hero)
1. Headline: the outcome for this audience, in at most ~10 words. Formulas that work:
   "{Outcome} without {pain}", "The {category} for {audience}", "{Result} in {time}".
2. Sub-headline: one or two sentences that say what it is, for whom, and how.
3. The primary call to action: a verb plus what they get - "Book a cupping class",
   "Reserve a table", "Get the menu". Never "Learn more", "Submit", "Click here".
4. One proof signal near the CTA: a short quote, a number with its basis, an opening date.
5. The hero visual: one image whose idea comes from the headline, not stock decoration.
Optional blocks, only what the offer needs: an eyebrow line above the headline (an announcement,
"Opening 14 March in Braga"), a secondary text link (never a second button of equal weight).

## 2. The sections, in order
Pick what the plan needs, keep this order, one idea per section:
1. Hero.
2. The problem or the change (what is new) - one short section.
3. Benefits: three to five, each a bold outcome then the concrete detail.
4. How it works / what you get: three steps or the menu highlights.
5. Proof: testimonials, a short story, numbers with their basis.
6. The offer's details: prices, hours, address, what is included.
7. FAQ: the real objections (price, time, where, who it is for), 4-8 questions.
8. The final call to action: the same action as the hero, restated.
9. Footer: contact, address, hours, legal links, a way back to the top.
Navigation links point at these sections (#menu, #visit) - and every link works.

## 3. Writing rules
- Benefit first, feature second: not "Single-origin beans" but "Taste the farm: single-origin
  pour-overs, brewed to order".
- Specific beats vague. Not "great coffee, great people" but "Roasted on Mondays, sold by
  Friday - nothing older than a week". Numbers, names, places, days.
- Short sentences. Active voice. Second person ("you") for the visitor.
- Sentence case for headings and buttons. One exclamation mark on the whole page at most.
- The tone from the plan holds everywhere, the footer included.
- System text is calm and specific: "Booked: Saturday 10:00, 2 seats" - not "Success!".

## 4. Content realism
- Write the real copy. No lorem ipsum, no "Your headline here", no [brackets], no TODO.
- The brand in the request is fictional: never present it as a real company, never claim real
  customers, awards, press or partners. Invented testimonials get plausible full names that fit
  the region and are marked in the HTML with \`data-placeholder\` so the owner replaces them.
- Numbers look real and carry a basis: "4.8 from 212 reviews (sample)", "since 2019".
  Prices look like prices (EUR 4.50, not EUR 5.00 everywhere). Dates in lists vary.
- Addresses, phones and emails are clearly fictional (example.com, 555 numbers) unless the
  request gave real ones.

## 5. Words that say nothing
Never: revolutionize, supercharge, cutting-edge, seamless, effortless, world-class, next level,
harness the power, unlock, elevate, game-changer, innovative, solutions, synergy. Say what the
thing does, in plain words.

## 6. Calls to action
- One primary CTA style on the page (the accent button); repeat the same action, do not invent
  new ones per section.
- The CTA says what happens next. A mailto: or tel: link is fine when there is no backend - say
  so in the text ("Email us to book").
- Reduce the risk next to it: "Free cancellation up to 24 h before", "No account needed".

## 7. Headings and structure in HTML
- One h1 (the headline). Each section starts with an h2; h3 inside. Never skip a level for size -
  size is CSS.
- Section ids are short and meaningful (#menu, #class, #visit), matching the nav.

## Self-check
- [ ] A stranger reading only the hero knows what it is, for whom, and what to do.
- [ ] One primary action, the same at the top and the bottom.
- [ ] Every benefit is specific; no banned word; no placeholder text.
- [ ] Fictional content is marked as a sample; nothing claims a real customer or award.`,
}

const quality: Skill = {
  name: 'site-quality',
  description:
    'The quality bar and test rubric for a static site: WCAG 2.2 AA essentials (contrast numbers, focus-visible, landmarks, one h1, alt text, labels), the head (title, description, canonical, Open Graph), performance basics, and a numbered checklist to score PASS/FAIL with evidence.',
  content: `# Site quality: the rubric

Use this to build right and to test. As a tester, score each numbered check PASS or FAIL with the
evidence (the file, the line or the value). A check that cannot be verified by reading the files
is "NOT CHECKED" with the reason - never a guessed PASS.

## A. Document and head
A1. \`<!doctype html>\`, \`<html lang="…">\` (the page's language), \`<meta charset="utf-8">\` first.
A2. Viewport: \`width=device-width, initial-scale=1\`; zoom not disabled.
A3. \`<title>\`: unique, 30-60 characters, the brand and what the page offers.
A4. \`<meta name="description">\`: 70-160 characters, says the offer and the action.
A5. \`<link rel="canonical">\` (an absolute URL; https://example.com/ while the domain is unknown).
A6. Open Graph: og:title, og:description, og:type, og:image (an image under /site/),
    and twitter:card = summary_large_image.
A7. A favicon (an SVG under /site/ is enough): \`<link rel="icon" href="…">\`.
A8. Theme colour meta for light and dark, when the design has a brand colour.

## B. Structure and semantics (WCAG 1.3.1, 2.4.x)
B1. Landmarks: header, nav (labelled if more than one), main (exactly one), footer.
B2. A "Skip to content" link first in the body, visible on focus, pointing at main.
B3. Exactly one h1; headings in order, no level skipped.
B4. Lists are ul/ol; buttons are <button>, links are <a href>; no clickable div or span.
B5. Every link's text makes sense alone (no "here", "read more" without context); links that
    open a new tab say so.
B6. Every in-site href and src resolves to a file under /site/; anchors (#id) exist.

## C. Perceivable (WCAG 1.1.1, 1.4.x)
C1. Every <img> has alt: what it shows and means; decorative ones alt="". SVG icons used alone in a
    button have an accessible name (aria-label or visually hidden text).
C2. Text contrast: 4.5:1 for normal text, 3:1 for large text (24px, or 18.66px bold) - compute
    each token pair with the WCAG relative luminance formula and show the number, in both themes.
C3. Non-text contrast: control borders, icons and the focus ring at 3:1 against what is next to
    them.
C4. Colour is never the only signal: links in body text are underlined; errors carry text.
C5. Text over an image passes contrast at its weakest point (a scrim if needed).
C6. Reflow: readable at 320px wide with no sideways scroll; text can be zoomed to 200%.

## D. Operable (WCAG 2.1.1, 2.4.7, 2.4.11, 2.5.8)
D1. Everything works with the keyboard alone, in a logical tab order; no positive tabindex.
D2. A visible \`:focus-visible\` style on every interactive element (outline 2px+, 3:1); never
    \`outline: none\` without a replacement. The focused element is not hidden under a sticky bar.
D3. Targets at least 24x24px (44x44 for primary actions on touch).
D4. Motion respects prefers-reduced-motion; nothing flashes; moving content can be paused.

## E. Forms (WCAG 3.3.x)
E1. Every input has a visible <label> (not a placeholder only), the right type and autocomplete.
E2. Errors are text, next to the field, linked with aria-describedby.

## F. Performance
F1. Nothing from another host: no CDN, font or analytics call (the site must work offline).
F2. No render-blocking script: scripts are \`type="module"\` or \`defer\`, at the end of the body.
F3. The hero image is not lazy, has fetchpriority="high"; images below it have loading="lazy".
F4. Every <img> has width and height (or an aspect-ratio box): no layout shift.
F5. Images are sensibly sized (no 4000px image in a 400px slot); SVG for illustrations and icons.
F6. CSS is two files at most (tokens, styles); no unused framework; total JS small and optional.

## G. Robustness and progressive enhancement
G1. The page reads completely with JavaScript off: the content is in the HTML, components
    upgrade it.
G2. Custom elements have hyphenated names, define themselves once, and do not throw when an
    attribute is missing.
G3. Valid, well-formed HTML: closed tags, unique ids, attributes quoted.
G4. Works in current Chrome, Firefox and Safari: no API that only one of them has without a
    fallback.

## H. Content
H1. No placeholder text (lorem ipsum, TODO, brackets) anywhere.
H2. Fictional sample content is marked (data-placeholder) and claims no real customer or award.
H3. Contact, address and hours are present and consistent wherever they appear.

## Report format (TEST-REPORT.md)
\`\`\`
# Test report
Result: PASS | FAIL (n of m checks failed)
| Check | Result | Evidence |
| A1 doctype, lang, charset | PASS | index.html:1-4 |
| C2 text contrast | FAIL | --color-text-muted on --color-surface 3.9:1 (needs 4.5:1) |
## Fixes for the builder
1. tokens.css: --color-text-muted #8a7f76 -> #6f655d (5.1:1 on surface).
\`\`\`
Route pass only when every check is PASS or NOT CHECKED with a good reason; otherwise fail, with
the fixes listed concretely: the file, what is wrong, what to write instead.`,
}

const heroArt: Skill = {
  name: 'site-hero-art-direction',
  description:
    "Art direction for a site's images: the hero as a visual metaphor of the headline, one imagery style kept in the design system (medium, palette, texture, composition, a prompt template), crops and legibility, delivery, quiet hero motion, an anti-template pass and one signature moment.",
  content: `# Hero art direction

The hero image carries the page as much as the headline does. It is part of the design system,
not stock decoration - and it is what makes this site look like nobody else's.

## 1. One idea, from the headline
Before making any image, write the metaphor in ONE sentence: what picture says the promise
without words. It shows the principle, not the category: not "a cup of coffee" for a café, but
"morning light through the roasting window, beans still smoking on the cooling tray" for
"Roasted on Mondays, sold by Friday". Never reuse a metaphor from an example; derive it from
this brand.

## 2. One imagery style per site, kept in the design system
Define it once in /site/guidelines.md and use it for the hero, the section art, the footer
scene and a 404, so the site reads as one piece:
- Medium: e.g. film photograph, risograph print, ink and watercolour, linocut, flat vector.
- Palette: taken from the colour tokens (name them), plus at most one neutral.
- Texture: grain, halftone, paper, hatching - or explicitly none.
- Composition rules: where the subject sits, how much negative space, the horizon, the angle.
- A prompt template with its negative prompt, for example:
  \`{subject}, {medium}, palette of deep espresso brown and copper, soft window light, subject on
  the right third, calm empty space on the left, fine film grain\`
  negative: \`text, letters, logos, watermarks, people's faces, brand names, extra fingers\`
Every image prompt on the site starts from this template; only {subject} changes.

## 3. Composition serves the copy
- Leave negative space where the text sits (usually the left half on wide screens) and put the
  subject on the opposite third.
- Give phones their own crop with <picture> and <source media="(max-width: 40rem)">: the text
  goes above or below the subject there, never on its busiest part.
- No text, letters or logos inside generated images: the page's own text does that.

## 4. Legibility
Text over an image must pass contrast (4.5:1, 3:1 for large text) at its WEAKEST point. When it
does not, add a scrim: a gradient from the text side, sized to the copy block, in the background
token's colour with opacity - or place the text beside the image instead of on it.

## 5. One edge treatment per page
Choose one and keep it everywhere: full bleed under the whole hero; an inset frame with the radius
token; or a soft feathered edge that dissolves into the page background (a mask-image gradient),
which suits illustrations on light pages. Never mix all three.

## 6. Making the images
- With an image tool: make two or three small variants of the hero from the template, pick the one
  that says the metaphor best and fits the composition, then make that one at full size. Say which
  you picked and why. Section images: one each, same template.
- Size: at least twice the largest display size (about 2400px wide for a full-bleed hero) when
  the tool allows; otherwise the largest it allows.
- Never real people, real faces, celebrities, logos, mascots or other brands' products.
- Without an image tool: draw simple, flat SVG illustrations in the token colours that follow
  the same composition rules - still one style, still the metaphor.

## 7. Delivery
- \`<img>\` with width and height (its real size) and a meaningful alt: what it shows AND what it
  means ("Beans cooling by the roasting window at dawn - the week's first batch").
- The hero image: \`fetchpriority="high"\`, never lazy. The rest: \`loading="lazy"
  decoding="async"\`.
- Decorative textures get \`alt=""\` or live in CSS.

## 8. Quiet hero motion (optional)
A living hero can carry ambient motion - drifting steam, slow light, a gentle parallax of one
layer - in CSS only (transform and opacity on an overlay), slow (6-20s loops, an ease curve, not
linear unless constant), and subtle. The still image stays the LCP element and is visible in the
first paint; the motion starts after load and is off under prefers-reduced-motion.

## 9. Anti-template pass
Before handing over, name every part that would look the same on any other site and either
justify it from the concept or re-author it:
- a centred hero with a pill, a headline and two equal buttons;
- a bento of equal cards; a three-column icon row; a logo strip; a stats row;
- a fade-up on every section; gradient text.
At least one element breaks the grid on purpose, and the break comes from the concept: an image
that crosses a section edge, type at a scale that plays against the image, a scene that continues
from the hero into the next section.

## 10. One signature moment
Besides the hero, the page has ONE memorable moment, placed in the middle of the argument (after
the benefits): e.g. a large tagline whose words turn from muted to full colour as they scroll in
(IntersectionObserver, plain text that screen readers read normally, full colour under reduced
motion), a full-width scene in the imagery style, or the product's real output built in HTML.
Not on every section - once.

## Self-check
- [ ] The metaphor is written in one sentence, and the hero shows it.
- [ ] guidelines.md holds the imagery style and the prompt template; every image follows it.
- [ ] Text over images passes contrast at its weakest point; phones get their own crop.
- [ ] No real people, logos or brands; every image has width, height and a meaningful alt.
- [ ] The anti-template pass is done; there is exactly one signature moment.`,
}

/** The built-in skills, in the order the panel lists them. */
export const BUILTIN_SKILLS: readonly Skill[] = [
  designSystem,
  layout,
  motion,
  copy,
  heroArt,
  quality,
]

export const BUILTIN_SKILL_NAMES: readonly string[] = BUILTIN_SKILLS.map((s) => s.name)

export const isBuiltinSkill = (name: string): boolean => BUILTIN_SKILL_NAMES.includes(name)

/** The skills a node of the website flagship names, by its job. */
export const SITE_SKILLS = {
  elaboration: ['site-copy-and-structure', 'site-hero-art-direction'],
  design: ['site-design-system', 'site-hero-art-direction'],
  interfaces: [
    'site-design-system',
    'site-layout-responsive',
    'site-motion',
    'site-copy-and-structure',
  ],
  product: [
    'site-design-system',
    'site-layout-responsive',
    'site-motion',
    'site-copy-and-structure',
    'site-hero-art-direction',
  ],
  review: [...BUILTIN_SKILL_NAMES],
  testing: ['site-quality'],
} as const
