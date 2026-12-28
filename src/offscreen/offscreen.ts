chrome.runtime.onMessage.addListener((message: { kind?: string; text?: string }, sender, respond) => {
  if (message?.kind !== 'copy' || sender.id !== chrome.runtime.id) return;
  const area = document.querySelector('textarea')!;
  area.value = message.text ?? '';
  area.select();
  // The async clipboard API needs focus, which a hidden page never has.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  respond(document.execCommand('copy'));
});
