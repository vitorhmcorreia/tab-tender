# Decisions

Why Tab Tender is the way it is. Each entry: what was decided, why, and what else was considered. Newest last.

## D1. Chromium and Firefox from one codebase (2026-12-28)

Both are supported from the first version, with one source tree and two packages. The browsers differ in few places
(ARCHITECTURE, "Differences between browsers"), and finding those late would have been more expensive.

Considered: Chromium only. Simpler, but the differences would then spread through the code before anyone looked.

## D2. No runtime dependencies, no UI framework (2026-12-28)

The popup has three panels and the settings page six sections. A DOM helper of about 200 lines covers that. Everything
in the package can be read by a store reviewer, there is nothing to update for security, and the popup opens
immediately.

Considered: Preact or Svelte (pleasant, but a dependency and a build layer for little gain at this size); the WXT
framework (does what `scripts/build.mjs` does in about 90 lines, and hides it); `webextension-polyfill` (not needed:
both browsers now return promises from `chrome.*` in Manifest V3).

## D3. One alarm for the earliest timer (2026-12-28)

Timers store the time they are due, and a single alarm is set for the first. Alarms are then derived data that can be
rebuilt from storage at any time.

Considered: one alarm per tab, named after the tab id, as Tab Reloader does. Tab ids change after a restart and
sometimes when a tab is unloaded, so alarms and tabs drift apart and need repair code.

## D4. A blocked refresh waits instead of being skipped (2026-12-28)

When a safeguard applies, the refresh stays due and happens when the reason ends. Skipping to the next interval means
that a 30-minute timer that finds you on the tab for one second leaves it stale for another 30 minutes. The popup and
the badge colour show that a timer is waiting, and why.

Considered: skipping, as Tab Reloader does; a maximum wait after which it refreshes anyway (in the backlog, as an
option).

## D5. "Viewing" means the front tab of the focused window (2026-12-28)

A dashboard on a second screen keeps refreshing, because its window doesn't have the focus. A single tab can opt out
with "Also refresh while I'm viewing it".

Considered: every window's front tab (would stop wall dashboards, a main use for timers).

## D6. Sound must have stopped for two minutes (2026-12-28)

Browsers report a tab as silent after about two seconds. In a call, everyone being quiet for a moment would look like
the end of it, and a refresh would hang up.

Considered: asking pages whether they use the microphone (needs access to every website).

## D7. Our own tracker list, known parameters only (2026-12-28)

Only parameters known to be for tracking are removed, because removing everything after `?` breaks video links, searches
and shops. The list was written for this project from public vendor documentation.

Considered: bundling the ClearURLs rules. They are the most complete, but their LGPL licence doesn't suit an MIT project
that ships them inside its package. They also include rules that change behaviour, not just links.

Consequence: the list is shorter, so users can add their own parameters and exclude sites.

## D8. Links are cleaned only when saved, copied or compared (2026-12-28)

*Still the default. D29 adds cleaning while browsing as a choice.*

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

Considered: running a script in the current page (fails on browser pages and in stores, and needs the page to have
focus).

## D12. Website access is optional, and only for the typing safeguard (2026-12-28)

*Since D29 it is also used for cleaning while browsing. Each use is switched on separately.*

Noticing unsent text requires a script in the page. Everything else works without it, so it is off until the user turns
it on and grants access. The script goes only into tabs with a timer, tabs about to be closed (D24) and tabs about to be
refreshed with all the others (D34). It answers yes or no, and never passes on the text.

It compares each field with its content before the user typed. Comparing with the page's `defaultValue` seems simpler,
but React and similar libraries keep that in step with what is typed, so changes would go unnoticed.

If the browser has frozen the tab and it doesn't answer, a timer uses the last reported state, and refreshes if there is
none. Text typed before the script got in is then lost, but waiting could mean never refreshing a sleeping tab. Closing tabs (D24) and
"Refresh all open tabs now" (D34) leave such a tab alone, because most of those tabs never reported anything.
Adding the script and asking it each wait at most 1.5 seconds.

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

Saving, closing duplicates and closing saved tabs happen at once and can be undone from the popup: for 10 seconds after
the action, and again if the popup is opened within a minute of it. Three actions ask for a second click, because
they have no undo: opening more than 20 tabs, resetting the settings, and refreshing all open tabs without the typing
safeguard (D34).

## D18. Pinned, playing and visible tabs are never closed as duplicates (2026-12-28)

Even if that leaves two copies open. Closing something in use costs more than an extra tab.

## D19. Shortcuts were chosen by testing (2026-12-28)

Chromium silently ignores a suggested shortcut it doesn't accept. `Alt+Shift+T`, `R` and `C` were the first choice and
all three were ignored. The current ones were picked from those it accepts, and a test checks that all four are
assigned. Ctrl+Shift combinations were avoided because browsers and web apps use most of them.

## D20. Readable packages (2026-12-28)

The packages are bundled but not minified. They are about 200 KB, and anyone can read what runs in their browser.

## D21. A tab still counts as viewed for 30 seconds after you leave it (2026-12-28)

An overdue refresh used to happen the moment the user left the tab. Leaving a half-filled form to copy something from
another tab is common, and coming back to an empty form is the worst thing this extension could do. 30 seconds covers a
short trip and hardly delays anything else.

Considered: refreshing at once (the first draft); a setting (one more thing to understand, for little).

## D22. "Away from the computer" is a separate choice, off by default (2026-12-28)

A locked screen holds refreshes by default. Ten minutes without keyboard or mouse can also mean that somebody is
watching a wall display, so it doesn't. Firefox reports only "idle", never "locked", so the locked option isn't shown
there: a switch that does nothing is worse than none.

Considered: treating idle as locked in Firefox (would stop dashboards without explanation).

## D23. Silent video counts as playing, if we may look (2026-12-28)

The browser tells extensions about sound but not about video. With page access the page can be asked. Muted looping
video is ignored, because it is almost always decoration and would hold the refresh forever.

## D24. Closing spares tabs that are busy (2026-12-28)

Undo brings back a page, but not a call or half-written text. "Close tabs once saved" and "Close duplicates" leave such
tabs open and say how many. With the typing safeguard on, this means running its script in tabs without a timer, when
they are about to be closed; in a tab that stays open it remains until the page loads again. The privacy policy says so.
A tab that doesn't answer in time stays open too (since 0.2.5): it may hold text, and closing it later costs one click.
A duplicate with a timer is also kept, unless the remaining copy has one.

## D25. The popup offers the typing safeguard when a timer starts (2026-12-28)

It is the only protection that is off at first, because it needs a permission. Hidden in the settings, nobody would find
it before losing text. The popup asks once, where it matters, and "Not now" is remembered. The permission question can
close the popup, so the background switches the safeguard on when the permission arrives.

Considered: asking at installation (a request for all websites with no context is a reason to uninstall).

## D26. Shop and network rules apply only to their public sites (2026-12-28)

`ref` and `tag` are trackers on `www.amazon.com` and real parameters on `console.aws.amazon.com`. Rules with such
generic names now list the subdomains they apply to. Missing a tracker is harmless; breaking a link, or closing a tab as
a false duplicate, is not.

## D27. A release runs every test first (2026-12-28)

The release workflow calls the CI workflow, both browsers included, and publishes only if all of it passes.

## D28. Personal terms are blocked at commit, and the list isn't in the repo (2026-12-28)

The repo is public, and paths, machine names or an email can slip in through a log or a script. `.claude/deny-list` is a
script that prints the terms from a private place, and the maintainer's pre-commit hook refuses new lines that contain
one. Anybody else who clones the repo gets an empty list, so nothing changes for them.

Considered: listing the terms here (it would publish what it protects); a git-ignored list (lost with the next clone).

## D29. Addresses can be cleaned while browsing, if the user turns it on (2026-12-28)

This brings in the automatic mode of the maintainer's Link Sanitizer fork, so that one extension does both. It changes
D8, whose concern was broken sites. What keeps that small: it is off by default; only the cautious list of D7 and D26 is
used; forms sent with POST are never touched; the popup can leave a site alone with one click; and parameters that sites add to
their own address (`_rdr`, `guccounter`) are kept, because the site would add them again forever. If another site does
that, it is left alone until the browser closes (D33).

Website access is shared with the typing safeguard. The page that asks says what for, so granting it for one never
switches on the other, and it is given back when neither needs it.

## D30. The browser does the cleaning, from rules (2026-12-28)

`declarativeNetRequest` changes the address before anything is sent, also after a redirect, and keeps the referrer. It
doesn't need the background to be running.

Considered: noticing the page load and sending the tab to the clean address, as the fork did. The request may already
be on its way with its trackers, links that go through a redirect (most newsletters) aren't caught, and the referrer is
lost. Catching clicks in every page, as Link Sanitizer 3.2 does: needs a script everywhere, delays each click, and
misses links opened from other programs.

Consequence: the rules can't do all that `cleanUrl` can. In Chromium, a parameter such as `fbclid` stays when the
address also has one without a value (`?wsdl`) or an empty part (`&&`), because the browser would rewrite those (D9).
Trackers after `#` stay too; they are never sent to the site. So do names in an unusual spelling (`FBCLID`, `fbcl%69d`),
and the names sites add to their own address, even if the user listed them.

## D31. The list of cleaned links is off by default, the totals are not (2026-12-28)

The list is a small browsing history, which nothing else here keeps. Totals are only numbers. Both cover links cleaned
while browsing, copying and opening; what is saved as a favorite isn't counted. The original
address is kept with each entry, to get back to a page if cleaning broke it. Turning the list off deletes it.

While addresses are cleaned as you browse, the original would be cleaned again, so the site must be left alone first.

## D32. What was not taken from Link Sanitizer (2026-12-28)

Version 3.1, on which the fork is based, and 3.2 were compared.

- **Its list as it is.** 3.1 matches the beginning of names, so `si` also removes `size`, `site` and `signature`. 3.2
  fixed that, but both remove names such as `campaign_id`, `partner_id` and `click_id` on every site, and 3.1 also
  `ref`, `session_id` and `share`. Only names that belong to a known tracker were added. Anybody can add the others.
- **Shortening with TinyURL.** It sends the link to another company, and Tab Tender makes no network requests.
- **Case-sensitive matching, keeping the part after `#`, reading the clipboard on opening.** Settings for problems that
  the way of cleaning here doesn't have, or a permission for one saved key press.

## D33. The loop guard counts what a site does by itself (2026-12-28)

0.2.0 counted how often a tab came to the same clean address. A page that added a changing value each time was never
noticed, and a person who opened one link three times was. Now the address doesn't matter, but who started the load
does. Cleanings are counted per tab and site when the site caused them: a script, a refresh, or a redirect. Anything a
person opens starts the count over. Three within 30 seconds is a loop, which also catches slow pages.

The browser says who it was in a request header, `Sec-Fetch-User`. Chromium and Firefox both send it for clicks and typed
addresses, and leave it out for scripts and refreshes. It needs no new permission, but the browser then hands over all
headers of the page request, cookies included. Only the names of the headers are looked at, and nothing is kept.

Browsers send it only to `https` sites and this computer. On plain `http`, a load that a page started could be a click, so
there it takes six requests within ten seconds. Such a load also starts the strict count over, like a click. A slower
loop that passes through a plain `http` address isn't noticed; the popup can still leave the site alone.

Chromium can fetch pages ahead of time, which looks like a typed address. Another header, `Sec-Purpose`, gives those away;
they neither count nor start the count over.

The Tidy panel shows a site that is left alone, because a wrong guess would otherwise look like cleaning is broken.

Considered: counting per site without asking who started it (fast browsing in a shop with trackers in its own links looks
the same); the `webNavigation` permission (one more to explain); asking the page whether it was clicked (a script in
every page).

## D34. "Refresh all open tabs now" covers every page and skips busy ones (2026-12-29)

One press reloads every page in the ordinary windows once, pinned tabs included, and sets no timer. A tab that already
has a timer starts its interval over.

It reaches tabs the user can't see, so it leaves out those that are playing, those a "never" rule covers, those without a
connection, and unloaded ones, which load fresh when opened anyway (D13). With the typing safeguard on, it also leaves
out those that hold unsent text and those that don't answer within the time limit: most were never watched, so silence
says nothing about text. The popup says how many and why. A tab being viewed, or left a moment ago, is refreshed: whoever presses the button expects it.

Without the typing safeguard nobody knows about unsent text, and a reload has no undo, so then the button asks for a
second click (D17). With it, one click is enough, although text in a rich editor is only found in the field used last. Its
script then also runs in tabs without a timer, as when closing (D24).

Considered: only the tabs with a timer (the first draft; not what was asked for); following "Apply to" (two more clicks
for the common case).

## D35. Syncing settings waits for the stores (2026-12-30)

`storage.sync` would carry settings and rules between browsers signed in to the same account. What it stores belongs to
the extension's ID. On Chromium a copy loaded from a folder gets an ID made from the folder's path (checked), so copies in
different folders would not share anything. Installed from one store, it has the same ID everywhere. The Firefox package
already names its ID. That Edge really syncs this data isn't confirmed; it has to be tried with the store version before
anything is built.

Considered: a fixed `key` in the manifest, which gives the folder copies one ID now. The browser treats a new ID as a new
extension, without its settings and website access, and the store version would bring that move a second time.
Exporting and importing the settings by hand covers the time until then, except for the two options that need website
access: an import never turns them on.
