# meet-bot

A server that a person or a company runs themselves. Give it the link of a Google Meet call: it asks
to join as a guest, somebody in the call admits it, and then it listens, answers when it is
addressed, and works on tasks.

> **Being built.** So far there is the browser half and a check of it on a real call (below).

## Read this first

- **Google offers no official way to do this.** The bot is an automated browser on Meet's page.
- **Google's terms may forbid it.** They name automated access against a page's `robots.txt` as abuse,
  and Meet's `robots.txt` disallows meeting links. Whether to run it is your decision.
- **It may be refused, and it may stop working any day.** The bot does not hide what it is: no faked
  browser, no captcha solving. If Meet refuses it, it says so and stops.

## Does Meet let it in? A check without a model or a key

You need a call of your own, Node 22.18 or newer, and pnpm.

```bash
pnpm install
pnpm --filter meet-bot exec playwright install chromium
pnpm --filter meet-bot probe https://meet.google.com/abc-defg-hij
```

1. Start the call in your browser and run the last line with its link.
2. A guest "Probe (AI assistant)" asks to join. Admit it. If you see no request, look for a second
   list of requests in the people panel: Meet puts guests it doubts there.
3. Say something. The guest beeps every four seconds and leaves after 40.

It prints each state it sees and how loud it heard the call (-100 dB is silence), and saves the last
picture of the page as `probe.png` in `examples/meet-bot`. The picture may show names. If the result is
`blocked` or `unknown`, run it once more with `--headed` at the end: then you see the browser.
