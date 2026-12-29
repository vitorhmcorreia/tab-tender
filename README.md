# Tab Tender

A browser extension that refreshes tabs on a timer, saves them to your favorites with clean links, and closes
duplicates. For Edge, Chrome and other Chromium browsers, and for Firefox.

It makes no network requests of its own, has no account and collects nothing.

| Refresh | Save | Tidy |
| --- | --- | --- |
| ![The Refresh panel with a countdown and a list of running timers](store/screenshots/popup-refresh-light.png) | ![The Save panel listing the tabs to save](store/screenshots/popup-save-light.png) | ![The Tidy panel with duplicates and link copying](store/screenshots/popup-tidy-light.png) |

## What it does

**Refresh on a timer**

- Refresh one tab, every tab in the window, or every tab, at 5, 10, 15 or 30 minutes or any interval from 30 seconds
  to 7 days (`45s`, `1h 30m`, `1:30`).
- Refresh all open tabs once, without setting a timer.
- Leave out pinned tabs, a page, or a whole site.
- Write rules such as "refresh `grafana.example.com` every 5 minutes" that apply to matching tabs from then on.
- A refresh waits while you're viewing the tab (and for 30 seconds after), while it plays sound, while the screen is
  locked, or while you're offline. It can also wait while you're away from the computer. With your permission, it waits
  while a page holds text you haven't sent or plays silent video. It isn't skipped: it happens when the reason is gone.
- Timers survive a browser restart.

**Save to favorites**

- Save all tabs into a dated folder, without pinned tabs, repeats or tracking parameters.
- See exactly what will be saved, and untick what you don't want.
- Optionally close the tabs afterwards. Tabs that are playing stay open. If you gave the permission above, so do tabs
  with unsent text and tabs that don't answer when asked for it. Undo brings the closed ones back.
- Open a saved folder again as a set of tabs.

**Tidy up**

- Close duplicate tabs, even when their links differ only in tracking parameters.
- Copy clean links, plain or as Markdown, or paste a text to clean the links in it.

**Clean links as you browse** (optional)

- Trackers such as `utm_source` and `fbclid` are removed before the page is asked for, so the site never sees them.
- See which parameters are removed by default, add your own, and leave a site alone with one click.
- See how much was removed and, if you want, a list of the last 100 links.

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+O` | Open Tab Tender |
| `Alt+Shift+E` | Start or stop refreshing this tab, at the last interval you used |
| `Alt+Shift+S` | Save this window's tabs |
| `Alt+Shift+L` | Copy this page's clean link |

You can change them in the browser's own shortcut settings. The right-click menu has the same actions except opening the
popup, and lets you pick one of your quick intervals. On a link, it can copy or open it clean.

## Install

Tab Tender isn't in the browser stores yet. Download the package for your browser from
[Releases](https://github.com/vitorhmcorreia/tab-tender/releases), or [build it](#development).

- **Edge, Chrome, Brave, Vivaldi:** unzip the `chromium` package. Open `edge://extensions` or `chrome://extensions`,
  turn on Developer mode, choose **Load unpacked** and pick the folder.
- **Firefox 142 or later:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick the
  `firefox` package. Firefox removes it when it closes; a permanent install needs a version signed by Mozilla.

## Permissions

| Permission | Why |
| --- | --- |
| Tabs | Read tab addresses and titles, and reload, open and close tabs |
| Bookmarks | Save sets of tabs and open them again |
| Clipboard | Copy a clean link from a shortcut or the menu |
| Idle | Know when the screen is locked or nobody is at the computer |
| Alarms, storage, context menus, favicon, offscreen | Timers, settings, menu entries, site icons from the browser's cache, and copying on Chromium |
| Scripting, network rules, network events | Do nothing without the access below: the check for unsent text, cleaning addresses, and counting what was cleaned |
| Access to websites (**optional**) | Only if you turn on "It has text I haven't sent" or "Also clean addresses while I browse" |

See the [privacy policy](PRIVACY.md).

## Limits

- **30 seconds is the shortest interval.** Browsers don't wake an extension more often than that reliably.
- **Private windows are not supported**, on purpose: timers remember addresses, and private ones must not be stored.
- **Unsent text is noticed only with your permission**, which the popup offers when you start a timer. Text typed
  *before* the timer was set is found in ordinary form fields; in rich editors and some web apps, only in the field you
  used last. The same goes for "Refresh all open tabs now" and for closing, in tabs without a timer.
- **Firefox doesn't tell extensions that the screen is locked.** Use "I'm away from the computer" there.
- **"All tabs" means the tabs open now.** For tabs you open later, add a rule. `*` matches every page.
- **Cleaning while browsing is careful.** Forms that send data (POST) are never touched, and a tracker can stay when removing it might
  break the link ([details](DECISIONS.md#d30-the-browser-does-the-cleaning-from-rules-2026-12-28)).
- Browser pages (`edge://`, `about:`) and extension stores can't be refreshed on a timer.

## Development

Needs Node.js 22 or later.

```sh
npm install
npm run build          # dist/chromium and dist/firefox
npm run watch          # the same, rebuilding on change
npm run check          # formatting, types, lint, unit tests
npx playwright install chromium
npm run test:chromium  # the built extension in a real Chromium
npm run test:firefox   # the built extension in a real Firefox; needs geckodriver
npm run lint:firefox   # Mozilla's add-on checks
npm run package        # zips for the stores
npm run screenshots    # README screenshots and store images, from the built extension
npm run icons          # PNG icons from the SVG; needs rsvg-convert
```

To release, change the version in `package.json` and [CHANGELOG.md](CHANGELOG.md), then push a matching tag such as
`v1.2.0`.

- [ARCHITECTURE.md](ARCHITECTURE.md): how it works
- [DECISIONS.md](DECISIONS.md): why it works that way
- [docs/PRIOR-ART.md](docs/PRIOR-ART.md): what was learned from similar extensions
- [BACKLOG.md](BACKLOG.md): what could come next

## License

[MIT](LICENSE)
