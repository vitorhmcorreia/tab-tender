# Decisions

Why Tab Tender is the way it is. Each entry: what was decided, why, and what else was considered. Newest last.

## D1. Chromium and Firefox from one codebase (2026-12-28)

Both are supported from the first version, with one source tree and two packages. The browsers differ in few places
(ARCHITECTURE, "Differences between browsers"), and finding those late would have been more expensive.

Considered: Chromium only. Simpler, but the differences would then spread through the code before anyone looked.

## D2. No runtime dependencies, no UI framework (2026-12-28)

The popup has three panels and the settings page six sections. A DOM helper of about 200 lines covers that. Everything in the
package can be read by a store reviewer, there is nothing to update for security, and the popup opens immediately.

Considered: Preact or Svelte (pleasant, but a dependency and a build layer for little gain at this size); the WXT
framework (does what `scripts/build.mjs` does in about 90 lines, and hides it); `webextension-polyfill` (not needed: both
browsers now return promises from `chrome.*` in Manifest V3).

## D3. One alarm for the earliest timer (2026-12-28)

Timers store the time they are due, and a single alarm is set for the first. Alarms are then derived data that can be
rebuilt from storage at any time.

Considered: one alarm per tab, named after the tab id, as Tab Reloader does. Tab ids change after a restart and
sometimes when a tab is unloaded, so alarms and tabs drift apart and need repair code.

## D4. A blocked refresh waits instead of being skipped (2026-12-28)

When a safeguard applies, the refresh stays due and happens when the reason ends. Skipping to the next interval means
that a 30-minute timer that finds you on the tab for one second leaves it stale for another 30 minutes. The popup and
the badge colour show that a timer is waiting, and why.

Considered: skipping, as Tab Reloader does; a maximum wait after which it refreshes anyway (in the backlog, as an option).

## D5. "Viewing" means the front tab of the focused window (2026-12-28)

A dashboard on a second screen keeps refreshing, because its window doesn't have the focus. A single tab can opt out with
"Also refresh while I'm viewing it".

Considered: every window's front tab (would stop wall dashboards, a main use for timers).

## D6. Sound must have stopped for two minutes (2026-12-28)

Browsers report a tab as silent after about two seconds. In a call, everyone being quiet for a moment would look like the
end of it, and a refresh would hang up.

Considered: asking pages whether they use the microphone (needs access to every website).

## D7. Our own tracker list, known parameters only (2026-12-28)

Only parameters known to be for tracking are removed, because removing everything after `?` breaks video links, searches
and shops. The list was written for this project from public vendor documentation.

Considered: bundling the ClearURLs rules. They are the most complete, but their LGPL licence doesn't suit an MIT project
that ships them inside its package. They also include rules that change behaviour, not just links.

Consequence: the list is shorter, so users can add their own parameters and exclude sites.

## D8. Links are cleaned only when saved, copied or compared (2026-12-28)

Pages you visit are never changed. ClearURLs rewrites requests as they happen, and its issue tracker shows the cost:
broken logins, documents and search results. Here the worst case is one imperfect saved link. It also means the
extension needs no access to websites for this.

## D9. Cleaning edits the text, not a parsed URL (2026-12-28)

`URLSearchParams` rewrites what it keeps: `%20` becomes `+` and `?a` becomes `?a=`. Signed links can stop working. The
code removes the matching parts of the string and touches nothing else.

## D10. Saved sets are ordinary bookmarks (2026-12-28)

They sync with the browser, can be edited anywhere, and remain if the extension is removed. Tab Session Manager keeps
sessions in its own database, and lost sessions are among the most discussed problems in its issue tracker.

The parent folder is remembered by id. Looking it up by name can pick a different folder with the same name. The only
lookup by name is for the default "Tab Tender" folder, and only in the one place it would be created.

Consequence: a set holds titles and addresses, not scroll positions, tab groups or pin state.

## D11. Copying uses `clipboardWrite` and a hidden page on Chromium (2026-12-28)

A shortcut or menu click has no visible page, and Chromium's service worker has no clipboard. An offscreen document can
copy, but without the permission the copy silently does nothing (a browser test caught this).

Considered: running a script in the current page (fails on browser pages and in stores, and needs the page to have focus).

## D12. Website access is optional, and only for the typing safeguard (2026-12-28)

Noticing unsent text requires a script in the page. Everything else works without it, so it is off until the user turns
it on and grants access. The script goes only into tabs with a timer, answers yes or no, and never passes on the text.

It compares each field with its content before the user typed. Comparing with the page's `defaultValue` seems simpler, but
React and similar libraries keep that in step with what is typed, so changes would go unnoticed.

If the browser has frozen the tab and it doesn't answer within 1.5 seconds, the last reported state is used.

## D13. "All tabs" doesn't wake unloaded tabs (2026-12-28)

Browsers unload tabs to save memory, and load them fresh when opened. Refreshing a hundred of them would use that memory
again for nothing. A timer set on one specific tab does wake it, because someone chose that tab.

## D14. Not available in private windows (2026-12-28)

Timers must remember addresses to survive a restart, and private addresses must never be stored. `"incognito":
"not_allowed"` guarantees that without relying on every line of code.

Considered: supporting them with timers kept in memory only (in the backlog).

## D15. The shortest interval is 30 seconds (2026-12-28)

Chromium doesn't fire alarms more often for installed extensions. Shorter intervals only work while the background
happens to be running, and users of other extensions report exactly that as unreliable timing.

## D16. Loading a page yourself doesn't reset its timer (2026-12-28)

The clock starts over only when Tab Tender refreshes the tab. Many web apps report a "page load" on every click, so
resetting on load would keep pushing the refresh away and make the countdown unpredictable.

## D17. Undo instead of confirmation (2026-12-28)

Saving, closing duplicates and closing saved tabs happen at once and can be undone for as long as the record lasts. The
popup offers it for a minute. Only opening more than 20 tabs asks first, because that can't be undone cheaply.

## D18. Pinned, playing and visible tabs are never closed as duplicates (2026-12-28)

Even if that leaves two copies open. Closing something in use costs more than an extra tab.

## D19. Shortcuts were chosen by testing (2026-12-28)

Chromium silently ignores a suggested shortcut it doesn't accept. `Alt+Shift+T`, `R` and `C` were the first choice and
all three were ignored. The current ones were picked from those it accepts, and a test checks that all four are
assigned. Ctrl+Shift combinations were avoided because browsers and web apps use most of them.

## D20. Readable packages (2026-12-28)

The packages are bundled but not minified. They are about 200 KB, and anyone can read what runs in their browser.
