// The hosts an answer may link to (the chat's `link-hosts`): the project's own (the Chrome
// extension's store page included) and the sponsorship links'. Any other link is drawn as text - the element enforces it where it renders
// (`@dudko.dev/agent-web-ui`'s `linkHostAllowed`). The demo page (public/index.html) carries the
// same list; tests/links.test.ts holds the two together and covers the sponsorship links.
export const LINK_HOSTS = [
  'dudko.dev',
  'agent.dudko.dev',
  'github.com/dudko-dev',
  'chromewebstore.google.com/detail/agent-by-dudkodev',
  'npmjs.com/package/@dudko.dev',
  'www.npmjs.com/package/@dudko.dev',
  'patreon.com/dudko_dev',
  'www.patreon.com/dudko_dev',
  'paypal.me/dudkodev',
  'www.paypal.me/dudkodev',
  'buymeacoffee.com/dudko.dev',
  'www.buymeacoffee.com/dudko.dev',
] as const
