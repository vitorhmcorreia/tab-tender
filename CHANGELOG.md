# Changelog

## 0.2.6 (2026-12-30)

- With "It has text I haven't sent" on, a page that answers late, about two seconds after being asked for unsent text, no
  longer loses it when you close tabs or refresh all open tabs. 0.2.5 fixed this only for pages that don't answer at all.
- "Refresh all open tabs now" counts a tab as refreshed, not as skipped, if its timer had just refreshed it.

## 0.2.5 (2026-12-29)

- With "It has text I haven't sent" on, closing saved or duplicate tabs leaves a page open that doesn't answer when asked
  for unsent text. Before, it was closed and its text was lost.
- "Refresh all open tabs now" leaves out a page that doesn't answer when asked for unsent text. Before, its text was lost.
- It also shows its result when an Undo was still on screen, stops asking for a second click once "It has text I haven't
  sent" is on, and doesn't refresh a tab twice when its timer is due at that moment.
- Correction to the notes for 0.2.4: unsent text is only noticed with "It has text I haven't sent" on. Without it, the
  button asks first.

## 0.2.4 (2026-12-29)

- "Refresh all open tabs now" in the Refresh panel reloads every open page once, without a timer. It leaves out tabs that
  are playing, hold unsent text, aren't loaded or are set to never refresh, and says how many.
- Clearer help in Link cleaning: how to exclude a site, and that opening a clean link counts too.

## 0.2.3 (2026-12-28)

- The settings show which parameters are removed by default, on every site and on particular ones.

## 0.2.2 (2026-12-28)

- A slow loop is also noticed when it began with a link to a plain `http` address, and any loop on a page that makes
  Chromium fetch other pages ahead of time.
- After an update of the extension, a site that was left alone for looping is cleaned again. Before, it stayed uncleaned
  until the browser closed, and the popup didn't say so.
- On plain `http` sites, a click that leads through several addresses with trackers counts once.

## 0.2.1 (2026-12-28)

- A page that puts a tracker back with another address each time no longer reloads forever.
- Opening the same link several times in a row no longer makes Tab Tender stop cleaning that site.
- The Tidy panel says when a site is left alone because it keeps putting trackers back, and can clean it again.
- Copying links in the Tidy panel counts in the totals.
- Pasted Markdown links and lists without spaces are split correctly, and file names are no longer taken for links.
- An address with an empty part (`&&`) is left as it is in Chromium.
- Two tracker names without a clear source are gone from the list.

## 0.2.0 (2026-12-28)

- Clean addresses while you browse, before the site sees the trackers. Off until you turn it on, because it needs access
  to websites. The popup can leave a site alone.
- "Open clean link in a new tab" in the right-click menu of links.
- Paste a text into the Tidy panel to get its links back clean.
- Totals of cleaned links and removed trackers and, if you want it, a list of the last 100.
- More e-mail and shop trackers are recognised (Klaviyo, Listrak, Springbot, Adobe).

## 0.1.1 (2026-12-28)

- Undoing a save updates the Save panel at once. Before, it could say "Nothing to save" until the popup was reopened.
- Undoing "Never refresh" brings back every timer it ended, not only the current tab's.
- A tab whose timer you stopped is no longer checked for unsent text.

## 0.1.0 (2026-12-28)

First version.

- Refresh one tab, a window or all tabs on a timer, with rules and exclusions by address.
- Hold a refresh while a tab is viewed, playing or holding unsent text, while the screen is locked, while nobody is at
  the computer, or while the browser is offline.
- Save tabs to dated favorites folders with clean links, and open them again.
- Close duplicate tabs. Copy clean links.
- Keyboard shortcuts, right-click menu, undo, light and dark theme.
