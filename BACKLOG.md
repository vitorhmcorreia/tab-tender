# Backlog

Ideas that are not in the current version, roughly in order of value. Nothing here is promised.

## Next

- **Publish in the stores.** The packages, [listing text](store/listing.md) and images are ready.
- **Portuguese translation.** All texts are already in `static/_locales`; it needs a `pt_PT` file and a review.
- **Keep tab groups when saving.** One subfolder per group, and the groups again when the set is opened.
- **Save the current tab only**, from the popup and a shortcut.
- **Maximum wait.** An option to refresh anyway after a timer has been held for some time (D4).

## Refreshing

- Refresh only between certain hours or on certain days.
- Random variation of the interval, for sites that dislike regular visits.
- Tell me when the page changed, by comparing a part of it before and after.
- Stop after a number of refreshes, or when a text appears.
- Apply "all tabs" to tabs opened later, without writing a rule.
- Private windows, with timers kept only in memory (D14).
- Notice text typed before the timer was set, or in a tab without one, in every rich editor, not only the one used last.
- Hold a timed refresh when the page doesn't answer and nothing is known about its text, for example a sleeping tab after an
  update of the extension (D12). It needs a limit, or such a tab is never refreshed.
- "Refresh all open tabs now" asks pages that don't answer one after another, about three seconds each. Ask several at once.
- Pages that were the result of a sent form make the browser ask before reloading. Detect them and hold.

## Saving and tidying

- Search in saved sets, and rename or delete them from the popup.
- Remember which tabs were pinned.
- Save automatically once a day, keeping the last few.
- Clean the links of existing bookmarks, with a preview.
- Remove unread counters such as "(3)" from saved titles.
- Find tabs not used for a long time.
- Firefox containers: treat the same page in two containers as two pages, and reopen in the right one. Needs another
  permission.

## Cleaning links

- A loop that passes through a plain `http` address and takes more than about two seconds per load isn't noticed (D33).
- More than about 470 own parameters ending in `*` exceed what Chromium allows, and the rules stay as they were.
- If the popup closes and website access is refused, access given later in the browser's settings switches on what was
  asked for then.
- Search in the list of cleaned links.
- Follow addresses that only wrap another one, such as `google.com/url?q=…`, without visiting the first.

## Under the hood

- Sync settings and rules between browsers with `storage.sync`, optional and off by default. Waits for the stores: synced
  data belongs to an extension ID, and a copy loaded from a folder gets its ID from the folder's path. Leave out what
  belongs to one computer (timers, the favorites folder, cleaned links, website access), split the data (8 KB per item),
  and update the privacy policy, because rules contain addresses.
- Update the tracker list separately from the extension. This would be its first network request, so it must be optional.
- Upload new versions to the stores from the release workflow.
- `web-ext`, used only to check the Firefox package, depends on libraries with open security advisories (`npm audit`). None
  is in the extension. Update it when a fixed version is out.
- A Firefox test for the typing safeguard, for a browser restart and for spared tabs.
- Fill in the store permission forms and test the upgrade from an installed older version.
