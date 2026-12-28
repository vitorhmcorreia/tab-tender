/** Copies text without a visible page. Chromium's worker has no clipboard, hence the helper page. */
export async function copyText(text: string): Promise<void> {
  if (__FIREFOX__) {
    await navigator.clipboard.writeText(text);
  } else {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.CLIPBOARD],
      justification: 'Copy a cleaned link after a keyboard shortcut or menu click',
    });
    try {
      const ok: unknown = await chrome.runtime.sendMessage({ kind: 'copy', text });
      if (ok !== true) throw new Error('Copy failed');
    } finally {
      await chrome.offscreen.closeDocument();
    }
  }
}
