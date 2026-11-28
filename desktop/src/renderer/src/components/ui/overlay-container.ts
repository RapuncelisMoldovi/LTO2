export function overlayContainer(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]');
  return dialogs.item(dialogs.length - 1) ?? document.querySelector<HTMLElement>(".shadcn") ?? document.body;
}
