// Starlight's route middleware: the JSON-LD of every docs page, made from the page's own title and
// description (the frontmatter that scripts/sync-docs.mjs writes) - the same words the page shows.
// A TechArticle that belongs to the site (WebSite, the home page's node).
/// <reference types="@astrojs/starlight" />
// (Starlight's types: `locals.starlightRoute`.)
import { defineRouteMiddleware } from '@astrojs/starlight/route-data'

const SITE = 'https://agent.dudko.dev'

export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute
  const { title, description } = route.entry.data
  const url = new URL(context.url.pathname, SITE).href
  const data = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: title,
    ...(description ? { description } : {}),
    url,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: 'dudko.dev agents', url: `${SITE}/` },
    author: { '@type': 'Person', name: 'Siarhei Dudko', url: 'https://dudko.dev' },
  }
  route.head.push({
    tag: 'script',
    attrs: { type: 'application/ld+json' },
    // `<` escaped: a title can never close the script element.
    content: JSON.stringify(data).replace(/</g, '\\u003c'),
  })
})
