import './read-only.css';

// Interactive sandbox mode: text edits, canvas arrangements, and ink live strictly in memory
// for the current tab and reset completely when the page is refreshed. File uploads are blocked.
document.documentElement.dataset.showcase = 'sandbox';

const ensureBadge = () => {
  if (document.querySelector('.showcase-access')) return;
  const topbar = document.querySelector('.topbar');
  if (!topbar) return;
  const badge = document.createElement('a');
  badge.className = 'showcase-access showcase-sandbox';
  badge.href = '../wiki/getting-started.html';
  badge.title = 'Interactive sandbox — text edits and arrangements stay in memory and reset on refresh. File uploads are disabled. Click to open the Suivelle wiki.';
  badge.textContent = 'Sandbox · resets on refresh';
  const searchBtn = topbar.querySelector('.topbar-search');
  if (searchBtn) topbar.insertBefore(badge, searchBtn);
  else topbar.append(badge);
};

let scheduled = false;
const root = document.getElementById('root');
if (root) {
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; ensureBadge(); });
  }).observe(root, { subtree: true, childList: true });
}
ensureBadge();

// Block all file uploads (file pickers and drag-and-drop files) in the hosted demo.
for (const type of ['click', 'change'] as const) {
  document.addEventListener(type, (e) => {
    if (e.target instanceof HTMLInputElement && e.target.type === 'file') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
}
for (const type of ['drop', 'dragover'] as const) {
  window.addEventListener(type, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
document.addEventListener('paste', (e) => {
  const hasFile = [...(e.clipboardData?.items ?? [])].some((item) => item.kind === 'file');
  if (hasFile) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
