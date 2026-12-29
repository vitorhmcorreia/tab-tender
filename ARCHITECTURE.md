# Architecture

Tab Tender is a Manifest V3 extension in TypeScript with no runtime dependencies. One source tree builds two packages,
for Chromium and for Firefox. The reasons behind the choices below are in [DECISIONS.md](DECISIONS.md).

## Overview

```
 popup / settings page                background (event-driven)                browser
┌──────────────────────┐  messages  ┌───────────────────────────┐          ┌───────────┐
│ reads storage and    │ ─────────► │ actions: timers.ts,       │ ───────► │ tabs      │
│ tabs directly        │            │ bookmarks.ts, tabs.ts     │          │ bookmarks │
│ never writes         │ ◄───────── │                           │          │ alarms    │
└──────────┬───────────┘   reply    │ engine.ts: what is due?   │ ◄─────── │ events    │
           │                        └───────┬───────────▲───────┘          └───────────┘
           │ storage.onChanged              │ writes    │ reads
           └───────────────────────── storage.local / storage.session
                       both sides use core/: pure functions, no browser API
```

| Folder | Contents |
| --- | --- |
| `src/core/` | All rules and decisions as pure functions: intervals, URL patterns, link cleaning, scheduling, save planning, duplicates, settings validation. No browser API, so all of it is unit-tested directly. |
| `src/background/` | Browser events, the refresh engine, bookmarks, menus, badge, clipboard, and the rules for cleaning while browsing. |
| `src/shared/` | Typed messages between pages and background, storage readers, translations. |
| `src/popup/`, `src/options/`, `src/ui/` | The two pages, and the small DOM toolkit and theme they share. |
| `src/content/typing-guard.ts` | Injected into tabs with a timer, into tabs about to be closed (D24), and into every page "Refresh all open tabs now" is about to reload (D34). Only when the typing safeguard is on. |
| `src/offscreen/` | A hidden page Chromium needs for copying (DECISIONS D11). |
| `static/` | HTML, icons and texts, copied as they are. |
| `src/manifest.json`, `scripts/build.mjs` | The common manifest, and the build that adds each browser's differences. |

## Rules that hold everywhere

1. **The background can stop at any moment.** The browser ends it after about 30 seconds without events. Nothing
   important lives in memory: state is read from storage every time, and all listeners are registered before the first
   `await` in `background/index.ts`.
2. **One writer.** Only the background writes settings and timers, and `background/store.ts` runs the changes one at a
   time. Pages ask through `call()` in `shared/messages.ts`.
3. **Every read is validated.** Settings always pass through `normalizeSettings`, so old, imported or damaged data
   becomes valid settings instead of an exception.
4. **Page content is never markup.** `ui/dom.ts` builds elements and inserts text as text. There is no `innerHTML`.

## Data

`storage.local`, kept across restarts:

| Key | Contents |
| --- | --- |
| `settings` | `Settings` in `core/types.ts` |
| `state` | `TimerState`: `timers`, `orphans` (timers whose tab is gone), `pausedAt` |
| `lastIntervalSec` | The interval the keyboard shortcut uses |
| `cleaned` | `Cleaned` in `core/cleaned.ts`: totals, and the list of cleaned links if it is on |

`storage.session`, cleared when the browser closes:

| Key | Contents |
| --- | --- |
| `startedAt` | Set once timers are restored; its absence means that still has to happen |
| `attention` | The tab being viewed, and when others were last left |
| `audible`, `typing` | Per tab: when sound last started or stopped; whether there is unsent text |
| `undo` | What the last save or close needs to be undone |
| `accessFor` | While the browser asks for website access: which feature wanted it |
| `looping` | Sites the loop guard leaves alone; the browser's session rule is made from it |

The browser itself keeps the rules for cleaning while browsing: the normal ones across restarts, and the sites the loop
guard leaves alone until it closes.

The popup keeps two small things in its own `localStorage`: the panel last used, and a "Not now" to the typing
safeguard.

## The refresh engine

`background/engine.ts` decides *when*; `core/schedule.ts` decides *what*.

**One alarm for all timers.** Each timer stores `dueAt`, an absolute time. `arm()` sets a single alarm for the earliest
one. Chromium delays alarms that are less than 30 seconds away, so for those a `setTimeout` runs as well and the alarm
is the fallback.

**A pass.** `tick()` takes the due timers, oldest first, and for each one:

1. checks for a reason to hold (below), asking the page last because that is slowest;
2. if there is one, records it with a time to look again, and moves on;
3. otherwise stores the next `dueAt`, *then* reloads the tab. If the browser stops the background in between, one
   refresh is missed rather than repeated;
4. waits half a second before the next reload, so many tabs don't load at the same moment.

Calls to `tick()` during a pass cause one more pass, never two at once. If a timer is still overdue after a pass, the
engine waits a second before trying again, and 30 seconds after an error, so a fault can never become a busy loop.
Before writing, the engine checks that the user hasn't changed the timer in the meantime.

**Holding.** A held refresh keeps its place and happens when the reason ends.

| Reason | Ends when | Noticed by |
| --- | --- | --- |
| `viewing` | 30 seconds after another tab or window gets the focus | tab and window events, noted in `attention.ts` |
| `audio` | two minutes without sound; silent video stops (needs page access) | check every 30 s |
| `typing` | the text is sent, cleared or restored | message from the page, check every 30 s |
| `locked`, `idle`, `offline` | unlock, keyboard or mouse use, network back | events, check every 60 s or 30 s |
| `unloaded`, `excluded`, `internal` | the tab shows a normal page again | tab events; the clock then starts over, because the page is fresh |

**"Refresh all open tabs now"** (D34) goes through the pages in ordinary windows, with or without a timer, half a second
apart. It runs outside a pass, so it also works while paused. `reasonToSkip()` applies the reasons above except
`viewing`, `locked` and `idle`. A page that doesn't answer is skipped too. A skipped tab isn't put
on hold, and a timer a tab already had starts over. If a timer refreshes a tab in the meantime, that counts.

**Which timer a tab has** is decided only by `resolveTimer()`, called whenever a tab or the settings change:

1. a "never" rule beats everything;
2. then a timer the user set, on this tab (`tab`) or on many (`all`);
3. then the first matching refresh rule (`rule`).

Skipping pinned tabs applies to `all` and `rule`. Stopping a rule's timer in one tab sets `stopped`, so the rule doesn't
start it again there. It lasts until the tab closes or leaves the rule's pages, or the user presses "Start again".

**Watching for unsent text.** `guardTyping()` runs after every change to timers and makes sure each timed tab has the
script, however it got its timer. Before a refresh the script is added again if it is missing, for example after an
update, and then looks for text that is already there. If the page doesn't answer in time, the last reported state counts
(D12).

**While paused** the clock stands still: `clock()` returns the moment of the pause, and everything set meanwhile counts
from there. Resuming moves all timers by the length of the pause.

**After a restart** tab ids are different. `reconcile()` gives each timer to a tab with the same address, at most one
timer per tab. Timers without a tab wait as orphans, and for ten minutes a tab that appears with the right address gets
its timer back. Orphans are deleted after seven days, for which the same alarm is used.

## Saving, closing and undo

`planSave()` works out what would be saved and why the rest is skipped. The popup's preview and the save itself both
call it with the same facts, including what the chosen folder already holds.

Saves go into a folder inside the parent folder, which is remembered by id. If a folder with that name is already
there, only pages it doesn't have are added. If creating a bookmark fails, those already created are removed.

Saves, closes and undo run one at a time, so two quick saves can't create the folder twice. Closing leaves out tabs that
are playing, hold unsent text or don't answer when asked for it, and says so (D24).

Each save or close that did something stores one undo record. Undo removes only bookmarks this save created, removes the
folder only if it is empty, and reopens closed tabs with their pin state, position and timer.

## Link cleaning

`cleanUrl()` removes known parameters from the text of the address and leaves every other byte alone. The list is in
`core/trackers.ts`: general parameters, and per-site ones that are only safe to remove there. `pageKey()` builds on it
to decide whether two tabs show the same page.

The settings show that same list. Each site entry has a readable form of its address for this (`shown`), and a unit test
checks that the entry applies there.

**While browsing** (D29, D30) the browser cleans by itself. `core/clean-rules.ts` turns the same list and the user's
additions into `declarativeNetRequest` rules, and `background/cleaner.ts` installs them whenever these settings change
or a new version arrives. From strongest to weakest:

| Priority | Rule |
| --- | --- |
| 100 | Leave a site alone that keeps adding a parameter back. Lasts until the browser closes |
| 5 | Leave alone what the user excluded |
| 4 | Cut out families (`utm_*`) and Amazon's `/ref=…` with a regular expression |
| 3 | Chromium only: stop here if a parameter has no value |
| 2, 1 | Remove plain names: the site's and the general ones, or only the general ones |

The browser looks at the address again after each change, until no rule matches. Two limits shape the rules: Firefox
stops at the first match, so a rule may only match if it changes something; Chromium allows regular expressions of only
about ten names.

To know what was cleaned, the background compares the address asked for with the one sent, using `webRequest` events.
Chromium reports only the first of several changes, so the steps in between aren't used.

**Loops** (D33). `core/loop-guard.ts` counts, per tab and site, the cleanings a site caused by itself, and starts over
when a person opens something. `startedBy()` reads that from the request's headers. A site that loops goes into
`looping`, and `cleaner.ts` makes the rule with priority 100 from that list. It does so at every start too, because an
update of the extension clears the list but not the rule.

## Differences between browsers

| | Chromium | Firefox |
| --- | --- | --- |
| Background | service worker | event page |
| Copying without a popup | hidden offscreen page | clipboard API |
| Site icons | `_favicon/`, from the browser's cache | inline in the tab data |
| Opening a large set | five at a time | tabs that load when first viewed |
| Menu on the tab strip | not available | yes |
| Cleaning next to a parameter without a value, or `&&` | plain names are left in | everything is removed |

`__FIREFOX__` is set at build time and the other browser's code is removed, so each package holds only what it can run.

## Tests

| Command | What it covers |
| --- | --- |
| `npm test` | `core/` and the texts |
| `npm run test:chromium` | The built extension in Chromium with a local web server that counts requests: timers; holds for viewing, sound, no connection, typing and silent video; rules, saving, undo, shortcuts, menus, cleaning while browsing, the background being stopped, a browser restart |
| `npm run test:firefox` | The main paths in Firefox |

The locked and away holds are covered by unit tests only, because a test can't lock the computer. The lost
connection is simulated by changing what the browser reports. One test plays real sound in a muted tab; the others that
need sound write the stored fact directly.

To avoid waiting, the browser tests move a timer's `dueAt` into the past instead of changing the clock. The typing tests
use a copy of the build with website access already granted, because a test can't click the browser's permission prompt.
The cleaning tests do the same, in both browsers. The unit tests run the rules through a small copy of the browser's
engine and compare the result with `cleanUrl()`.
