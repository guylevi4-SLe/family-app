// Web addresses inside a chat message, so they can be tapped.

const URL_RE = /https?:\/\/[^\s<>"]+/gi;

/** The text cut into plain runs and addresses (without the punctuation that ends a sentence around them). */
export function splitLinks(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const href = m[0].replace(/[.,;:!?'")\]]+$/, '');
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: href, href });
    last = at + href.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** True for a link to this app itself (it opens inside it, not in a new browser tab). */
export function isAppLink(href: string, origin: string) {
  try {
    return new URL(href).origin === origin;
  } catch {
    return false;
  }
}

/** Asks the app to open one of its own links in place (the home screen listens). */
export function openInApp(href: string) {
  window.dispatchEvent(new CustomEvent('open-app-link', { detail: href }));
}
