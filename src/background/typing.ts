import { PAGE_ACCESS } from '../shared/page-access.ts';
import { readTabFact } from './store.ts';

const PROBE_TIMEOUT_MS = 1500;

export const hasPageAccess = (): Promise<boolean> => chrome.permissions.contains(PAGE_ACCESS);

/**
 * Starts watching a tab for typing. Safe to call repeatedly. `scan` also looks for text
 * that was there before; after a page load that would only find what the browser filled in.
 * Returns whether that was done in time. A page that refuses scripts counts as done.
 */
export async function watchTyping(tabId: number, scan: boolean): Promise<boolean> {
  if (!(await hasPageAccess())) return true;
  const target = { tabId, allFrames: true };
  // Browser pages, stores and error pages refuse scripts. There is nothing to lose there.
  // A frozen tab never answers, so nobody may wait for it forever.
  const done = await answered(
    chrome.scripting.executeScript({ target, files: ['typing-guard.js'] }).then(() =>
      chrome.scripting.executeScript({
        target,
        func: (x) => globalThis.__tabTender?.begin(x),
        args: [scan],
      }),
    ),
  );
  return done !== 'timeout';
}

export interface PageState {
  /** Text that a reload would lose. */
  typing: boolean;
  /** A video is playing, with or without sound. */
  video: boolean;
  /** The page didn't answer in time, and nothing says that it holds text. It may still do. */
  silent: boolean;
}

/** Asks a page what a reload would interrupt. Only call it with the typing safeguard on. */
export async function askPage(tabId: number): Promise<PageState> {
  if (!(await hasPageAccess())) return { typing: false, video: false, silent: false };
  // The script can be missing, for example after an update. Then it looks for text now.
  const looked = await watchTyping(tabId, true);
  const frames = await answered(
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({
        typing: globalThis.__tabTender?.dirty() ?? false,
        // A muted loop is decoration, such as a moving page background.
        video: [...document.querySelectorAll('video')].some(
          (v) => !v.paused && !v.ended && v.readyState > 2 && !(v.muted && v.loop),
        ),
      }),
    }),
  );
  if (frames === 'timeout') {
    const typing = (await readTabFact('typing', tabId)) === true;
    return { typing, video: false, silent: !typing };
  }
  const typing = frames.some((f) => f.result?.typing);
  // A page that wakes up late can answer "no text" before the script has looked for any.
  return { typing, video: frames.some((f) => f.result?.video), silent: !looked && !typing };
}

/** The result, `'timeout'` if the page doesn't answer, or an empty list if it refuses. */
async function answered<T>(
  request: Promise<chrome.scripting.InjectionResult<T>[]>,
): Promise<chrome.scripting.InjectionResult<T>[] | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(resolve, PROBE_TIMEOUT_MS, 'timeout');
  });
  const result = await Promise.race([request.catch(() => []), timeout]);
  clearTimeout(timer);
  return result;
}
