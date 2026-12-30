# Layout checks

What to look at when a change touches anything a person sees, in the web libraries
(`agent-web-ui`, `agent-web-react`, `agent-web-element` and the wrappers), in `agent-flutter`, and
in the apps built on them.

## Sizes

| Screen | Size, px | What is special |
| --- | --- | --- |
| The narrowest phone, upright | 320 x 568 | the least width |
| A phone, upright | 390 x 844 | most people |
| The narrowest phone, on its side | 568 x 320 | the least height |
| A phone, on its side | 844 x 390 | wide enough for the chat list beside the chat, but low |
| A large phone, on its side | 932 x 430 | the same, with a second panel |
| A tablet, upright and on its side | 768 x 1024, 1024 x 768 | two panels leave the chat the least width |
| A computer | 1440 x 900 | |
| A computer's smallest window | 400 x 480 | the desktop app does not go below it |

A phone on its side is the size most often forgotten: by width it is a small tablet, by height it
has less room than any phone upright.

## What must hold at every size

1. Nothing leaves its bar, card or window, and nothing lies over something else.
2. A label is whole, ends in an ellipsis, or is left out whole. It is never broken into a column of
   letters or cut in the middle of a letter.
3. Every button can be seen and pressed: 44 px on a touch screen.
4. The page does not scroll sideways.
5. In a low window the field to write in, a dialog's buttons and at least one message stay
   reachable; what does not fit scrolls.
6. Turning the screen keeps the draft, the place in the chat and what is open.
7. The notch and the home indicator cover nothing, on its side at both ends.
8. With the keyboard open the field is above it.

## With what

- Both panels open, then one, then none.
- The longest real content: every kind of usage in the header, long names of chats, files, models
  and servers, a file name with no spaces.
- Text at 200 %.
- A long language (German, Russian) and a right-to-left one (Arabic).
- Light and dark, `standard` and `glass`.

## Screens

- The chat: header, transcript, composer with its menus, the list of chats, files and a preview, the
  helpers, a pipeline's graph, every consent card.
- The start: the first screen, a provider's form, the download of a model.
- Settings: every tab and every dialog opened from it.
- Backup and restore, "Delete everything", "What's new".

## By hand

What no test sees: a real keyboard, a real notch, a platform's own views.

- A real phone: type, then turn it both ways; the same with a file preview and a graph open.
- A phone on its side with the keyboard up: see what you type, reach Send and Stop, queue two
  messages.
- A small phone: add an MCP server with the keyboard up.
- Text at 200 %: "Delete everything", Settings > Models, Settings > App and data.
- A tablet upright and in split view, in Russian and German: the composer's toolbar.
- A computer: the window at its smallest; maximise it with a graph open.
- Dictation, the image viewer, an MCP server's questions and apps, signing in.

## Tests that hold it

| What | Where |
| --- | --- |
| The web app's header at every size above | `apps/app/e2e/header-room.spec.ts` |
| The composer full (6 attachments, a long draft, messages waiting), a question and an approval: the header and Send on screen, a transcript, the card reachable - 320 x 568, 568 x 320, 844 x 390, 390 x 844, 1280 x 800, 568 x 160 | `apps/app/e2e/layout.spec.ts` |
| A phone on its side with a notch and both panels open (844, 852 and 932 px wide): the header's buttons inside it, the column's full width used, no word of the name cut | `apps/app/e2e/pwa-layout.spec.ts`, `packages/agent-flutter/test/panels_test.dart` |
| A folder six deep: the file's name readable, its size over no button | the same |
| A notch on a phone on its side: menus, the graph, the model picker and a dialog inside it | the same |
| Settings at 320 px in Russian, in German and with text at 200 %: no word broken in two, no field under a dialog's buttons | the same |
| The model's chip whole beside a running helper, 44 px for a finger, long model ids told apart | the same |
| With no script and no style, "Reload" can be pressed | the same |
| The demo: the key and Send reachable in a wide, low window; the header's links whole at 320 px | `packages/agent-web-react/e2e/layout.spec.ts` |
| The extension: a long site name whole in the bar above the composer | `apps/chrome/e2e/site-bar.spec.ts` |
| The Flutter header at the same sizes, text at 100 % and 200 % | `packages/agent-flutter/test/widgets_test.dart` |
| Turning and resizing the chat keeps the draft, the preview, the open folders and the graph | `packages/agent-flutter/test/turn_test.dart` |
| A low chat with messages waiting keeps the input and Stop | `packages/agent-flutter/test/footer_fit_test.dart` |
| The composer's toolbar in every language | `packages/agent-flutter/test/toolbar_locales_test.dart` |
| The Flutter app's screens on small ones, large text, the keyboard up | `apps/app-flutter/test/screens_fit_test.dart` |

A layout fault that reached a person gets a test at the size it was seen at, in the web and in
Flutter, and the fix goes into the library. The test measures (what is out of its box, what lies
over what), it does not compare pictures. A measurement taken right after the window changes its
size can pass by chance: wait a few frames first (`resize` in `apps/app/e2e/layout.spec.ts`), and
check that what is measured is there at all (nothing drawn is under no notch).

## How the chat behaves when it is low

The chat watches its own height (not the window's: a host may give it a small box on a tall
page). Under 430 px it takes `awr-chat--short` - a compact header and box, one line of
attachments, a consent or question card no taller than the transcript - and under 240 px (a
keyboard up on a phone on its side) `awr-chat--tiny`. On a phone held upright the header keeps
its size when the keyboard opens: it must not move under the finger. Whatever waits in the
message box, its lists scroll and the header and Send stay.

## By hand, before a release: the web

What no test here sees - do it on a real phone, and in the narrowest desktop panel:

- A phone on its side with the keyboard open: type, attach, send, answer a consent card.
- Turn the phone while a run goes and while a menu is open: nothing jumps, the draft stays.
- The notch at both ends (turn the phone both ways): menus, the model picker, dialogs, the graph.
- Safari on iOS: the panels, the composer's menus, scrolling inside a card does not move the page.
- Text at 200 % and the system's large text: Settings, a consent card, the backup dialog.
- A right-to-left message (Arabic, Hebrew): the bubble reads from the right, code stays left.
- The extension's side panel at its narrowest, on a page with a long host name.
