# Privacy policy: Tab Tender

Last updated: December 29, 2026

Tab Tender works entirely inside your browser. It does not collect, send, share or sell any data, and it makes no
network requests of its own. It has no account, analytics or advertising. Reloading or opening a tab makes the browser
contact that website, exactly as if you had done it.

**What is stored on your device**

- Your settings and rules, the interval you last used, the panel you last opened, and whether you answered "Not now" to
  the offer to hold refreshes for unsent text.
- The addresses of tabs that have a timer, so that timers survive a restart. If you stop a timer that comes from a rule,
  the address stays until the tab closes or goes elsewhere. Otherwise it is removed when the timer ends, or after seven
  days if the tab doesn't come back (or the next time the browser runs after that).
- Until the browser closes: which tab you are viewing and when you left others in the last ten minutes, by number and
  not by address; which tabs played sound or hold unsent text; and what is needed to undo your last save or close,
  including the addresses of the closed tabs. While cleaning addresses as you browse, also the names of sites that keep
  putting a tracker back, so that they are left alone.
- How many links were cleaned and how many trackers were removed. If you turn on "Keep a list of cleaned links", also the
  last 100 of those links, before and after cleaning. Turning it off deletes the list, and you can clear it at any time.
- Saved sets are ordinary bookmarks. If you sync bookmarks with your browser account, they sync too.

**Optional access to websites**

If you turn on "It has text I haven't sent", the extension asks for access to websites. It then runs a small script in
tabs that have a timer, and in tabs you ask it to close or to refresh all at once, to find out whether a field was changed
or a video is playing. In a tab that is left open or not refreshed because of the answer, or because there was none, the
script stays until the page is loaded again. Only "yes" or "no" leaves the page. What you type is never stored or sent.
Turning the option off, or resetting the settings, gives the access back, unless the option below still needs it.

If you turn on "Also clean addresses while I browse", it asks for the same access. The browser then removes trackers from
the address of each page you open, before asking the website for it. The extension sees these addresses in order to
count what was removed. To tell a click from a page that reloads itself, it also looks at which headers the browser sends
with the request. The browser hands these over together, cookies included; the extension reads only their names and keeps
none of them. It stores the addresses only in the list described above, and only if you turned that on. With only the
first option on, the browser reports these addresses and headers too, and the extension discards them at once.

**Private windows**

The extension doesn't run in them.

Questions: open an issue at https://github.com/vitorhmcorreia/tab-tender/issues.
