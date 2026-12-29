# Store listing

Text for the Edge, Chrome and Firefox stores. Images: `listing-*.png` (1280×800) and `tile-*.png` (440×280, 1400×560)
in this folder, made by `npm run screenshots`.

**Name:** Tab Tender

**Summary** (also in the manifest, at most 132 characters): see `app_description` in `static/_locales/en/messages.json`.

**Category:** Productivity / Tabs

**Description**

> Keep the tabs you watch fresh, and the rest under control.
>
> REFRESH ON A TIMER
> • One tab, a whole window or all tabs, every 5, 10, 15 or 30 minutes, or any interval from 30 seconds
> • Skip pinned tabs, and pages or sites you choose
> • Rules that apply by themselves, such as "refresh this dashboard every 5 minutes"
> • Waits while you're viewing the tab, during sound or calls, with the screen locked (not in Firefox) or without a connection
> • Optional: waits while a page has text you haven't sent
>
> SAVE TO FAVORITES
> • All tabs into a dated folder, without pinned tabs and repeats
> • Links saved without tracking parameters such as utm_source and fbclid
> • Open a saved folder again as a set of tabs
>
> TIDY UP
> • Close duplicate tabs, with undo
> • Copy clean links, plain or as Markdown, or paste a text to clean its links
> • Optional: remove trackers from addresses as you browse, before the site sees them
>
> PRIVATE
> • No account, no analytics, no network requests. Free and open source.

**Permission reasons**

| Permission | Text for the reviewer |
| --- | --- |
| `tabs` | Read the address and title of open tabs to refresh, save and compare them, and to open and close them when the user asks. |
| `bookmarks` | Save sets of tabs as bookmarks in a folder, list these sets, and open them. |
| `alarms` | Wake up when a refresh is due. |
| `storage` | Keep settings and running timers on the device. |
| `contextMenus` | Entries to start a timer, save tabs, and copy or open clean links. |
| `clipboardWrite`, `offscreen` | Copy a clean link after a keyboard shortcut or menu click. |
| `idle` | Hold refreshes while the screen is locked or, if chosen, nobody is at the computer. |
| `favicon` | Show site icons in the popup from the browser's own cache. |
| `declarativeNetRequestWithHostAccess` and optional website access | Only if the user turns on cleaning while browsing: removes known tracking parameters from the address of pages being opened. |
| `webRequest` | Counts what the rules above removed, by comparing the address asked for with the one sent, and notices a site that keeps putting a parameter back, using a header that says whether a person opened the page. Only watches; nothing is blocked or read from pages. |
| `scripting` and optional website access | Only if the user turns on the safeguard for unsent text: checks whether a field was changed or a video is playing, in tabs that have a timer or that the user asks to close or refresh. Returns yes or no. |

**Data use:** none collected. **Remote code:** none. **Privacy policy:**
https://github.com/vitorhmcorreia/tab-tender/blob/main/PRIVACY.md

**Notes for reviewers (Firefox):** built from TypeScript with esbuild, not minified. To reproduce: `npm ci && npm run build`,
output in `dist/firefox`.
