/**
 * Article HTML, made safe to store and render — with no DOM and no dependency.
 *
 * Client notes 2026-10-04 §2 — "opening an article doesn't work". This module
 * used isomorphic-dompurify, which on the server runs DOMPurify inside jsdom,
 * and jsdom does not load in the production server runtime. The article page
 * imports this module at the top, so EVERY /articles/<slug> URL — even one that
 * doesn't exist — answered 500, whichever link it was opened from. The list
 * page hid the problem: a client component whose server render throws is just
 * rendered again in the browser, where DOMPurify has a real DOM. The article
 * save actions (practitioner and admin) imported it too.
 *
 * So this is a small allowlist sanitizer that runs the same on server and
 * client. It never passes markup through: the input is tokenised and the
 * output is rebuilt from scratch — only the tags below, only the attributes
 * below (each value checked, then re-escaped), all text escaped. Anything it
 * doesn't recognise is dropped or escaped, never echoed raw, so a parsing
 * difference from a browser can change how an article looks but can't inject
 * anything.
 */

/** What the in-app TipTap editor produces (StarterKit + Link). */
const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "em", "b", "i", "u", "s",
  "h1", "h2", "h3", "h4", "ul", "ol", "li",
  "a", "blockquote", "code", "pre", "hr",
]);
const VOID_TAGS = new Set(["br", "hr"]);
/** Opening one of these closes an open <p>, as an HTML parser would. */
const BLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "ul", "ol", "blockquote", "pre", "hr"]);
/** Dropped together with everything inside them — never kept as text. */
const DROP_CONTENT_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "noscript", "noembed",
  "noframes", "template", "textarea", "title", "svg", "math", "select",
  "xmp", "head", "frameset",
]);
const SAFE_URL_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
const SAFE_REL_TOKENS = new Set(["noopener", "noreferrer", "nofollow", "ugc"]);

/** Decoded for plain-text previews and URL checks; anything else stays literal. */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: String.fromCharCode(0xa0),
  hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", bull: "•",
};

const HTML_SPACE = /[\t\n\f\r ]/;
const TAG_NAME = /[a-zA-Z][^\t\n\f\r />]*/y;
const ATTR_NAME = /[^\t\n\f\r />][^\t\n\f\r />=]*/y;
const UNQUOTED_VALUE = /[^\t\n\f\r >]*/y;
/** A character reference that is well-formed, so text may keep it as written. */
const CHAR_REF = /^&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/;

type Token =
  | { type: "text"; value: string }
  | { type: "start"; name: string; attrs: [string, string | null][] }
  | { type: "end"; name: string };

function skipSpace(html: string, from: number): number {
  let i = from;
  while (i < html.length && HTML_SPACE.test(html[i])) i++;
  return i;
}

/** Index just past the next `>` at or after `from`, or the end of the input. */
function pastNext(html: string, needle: string, from: number): number {
  const at = html.indexOf(needle, from);
  return at === -1 ? html.length : at + needle.length;
}

/**
 * HTML split into text, start tags and end tags. Comments, doctypes and
 * processing instructions disappear; so do the DROP_CONTENT_TAGS with
 * everything inside them; a tag cut off by the end of the input is dropped.
 */
function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  const n = html.length;
  let i = 0;
  let text = "";
  const flush = () => {
    if (text) tokens.push({ type: "text", value: text });
    text = "";
  };

  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      text += html.slice(i);
      break;
    }
    text += html.slice(i, lt);
    i = lt;
    const next = html[i + 1];

    if (next === "!") {
      i = html.startsWith("<!--", i) ? pastNext(html, "-->", i + 4) : pastNext(html, ">", i + 2);
      continue;
    }
    if (next === "?") {
      i = pastNext(html, ">", i + 2);
      continue;
    }

    const isEnd = next === "/";
    TAG_NAME.lastIndex = isEnd ? i + 2 : i + 1;
    const nameMatch = TAG_NAME.exec(html);
    if (!nameMatch) {
      if (isEnd) {
        // "</>" or "</ ..." — not a tag, and not text either.
        i = pastNext(html, ">", i + 2);
      } else {
        // A lone "<" is just a character.
        text += "<";
        i += 1;
      }
      continue;
    }
    const name = nameMatch[0].toLowerCase();
    let j = TAG_NAME.lastIndex;

    // Attributes, up to the `>` that really ends the tag (quotes respected).
    const attrs: [string, string | null][] = [];
    let closed = false;
    while (j < n) {
      const c = html[j];
      if (c === ">") {
        j += 1;
        closed = true;
        break;
      }
      if (c === "/" || HTML_SPACE.test(c)) {
        j += 1;
        continue;
      }
      ATTR_NAME.lastIndex = j;
      const attrMatch = ATTR_NAME.exec(html);
      if (!attrMatch) {
        j += 1;
        continue;
      }
      j = skipSpace(html, ATTR_NAME.lastIndex);
      let value: string | null = null;
      if (html[j] === "=") {
        j = skipSpace(html, j + 1);
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, j + 1);
          if (end === -1) {
            j = n;
            break;
          }
          value = html.slice(j + 1, end);
          j = end + 1;
        } else {
          UNQUOTED_VALUE.lastIndex = j;
          value = UNQUOTED_VALUE.exec(html)?.[0] ?? "";
          j = UNQUOTED_VALUE.lastIndex;
        }
      }
      attrs.push([attrMatch[0].toLowerCase(), value]);
    }

    if (!closed) {
      // The input ends inside a tag — the tag and the rest go.
      i = n;
      break;
    }
    i = j;
    flush();

    if (isEnd) {
      tokens.push({ type: "end", name });
      continue;
    }
    if (name === "plaintext") {
      i = n;
      break;
    }
    if (DROP_CONTENT_TAGS.has(name)) {
      // Skip to this element's own end tag.
      const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi");
      close.lastIndex = i;
      const found = close.exec(html);
      i = found ? pastNext(html, ">", found.index) : n;
      continue;
    }
    tokens.push({ type: "start", name, attrs });
  }
  flush();
  return tokens;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);?/g, (match, ref: string) => {
    if (ref[0] === "#") {
      const hex = ref[1] === "x" || ref[1] === "X";
      const code = parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      const valid = Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : String.fromCharCode(0xfffd);
    }
    return NAMED_ENTITIES[ref] ?? match;
  });
}

/** Text content, escaped. A well-formed character reference is kept as written. */
function escapeText(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "<") out += "&lt;";
    else if (c === ">") out += "&gt;";
    else if (c === "&") out += CHAR_REF.test(value.slice(i, i + 40)) ? "&" : "&amp;";
    else out += c;
  }
  return out;
}

/**
 * An attribute value as the browser should read it — every `&` escaped, so
 * what the browser decodes is exactly the string that was checked.
 */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Whitespace, control and invisible formatting characters — none of them count in a URL scheme. */
function isIgnorableInUrl(code: number): boolean {
  return (
    code <= 0x20 ||
    (code >= 0x7f && code <= 0xa0) ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202f) ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** A link target that can't run script: http(s), mailto, tel, or relative. */
function safeHref(raw: string): string | null {
  const decoded = decodeEntities(raw).trim();
  // Browsers ignore whitespace and control characters inside a URL, so the
  // scheme is read with all of them removed.
  const compact = Array.from(decoded).filter((ch) => !isIgnorableInUrl(ch.codePointAt(0) ?? 0)).join("");
  if (!compact) return null;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact);
  if (scheme) return SAFE_URL_SCHEMES.has(scheme[1].toLowerCase()) ? decoded : null;
  // No scheme: a relative link — unless a colon still sits before the path.
  if (compact.split(/[/?#]/, 1)[0].includes(":")) return null;
  return decoded;
}

function attributesFor(name: string, attrs: [string, string | null][]): string {
  const get = (key: string) => attrs.find(([k]) => k === key)?.[1] ?? null;
  const out: string[] = [];

  const dir = get("dir")?.trim().toLowerCase();
  if (dir === "rtl" || dir === "ltr" || dir === "auto") out.push(`dir="${dir}"`);
  const lang = get("lang")?.trim();
  if (lang && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/.test(lang)) out.push(`lang="${lang}"`);

  if (name === "a") {
    const href = get("href");
    const safe = href === null ? null : safeHref(href);
    if (safe !== null) out.push(`href="${escapeAttr(safe)}"`);
    const newTab = get("target")?.trim().toLowerCase() === "_blank";
    const rel = new Set(
      (get("rel") ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => SAFE_REL_TOKENS.has(token))
    );
    if (newTab) {
      out.push('target="_blank"');
      rel.add("noopener");
      rel.add("noreferrer");
    }
    if (rel.size > 0) out.push(`rel="${[...rel].join(" ")}"`);
  }

  return out.length > 0 ? ` ${out.join(" ")}` : "";
}

/** True when the input holds no markup at all — plain text from an older source. */
function isPlainText(value: string): boolean {
  return !/<[a-zA-Z/!?]/.test(value);
}

/**
 * Sanitize article HTML before persisting or rendering. Only the tags the
 * in-app editor produces survive, with `href` (safe schemes only), `target`,
 * `rel`, `dir` and `lang`; everything else — script, style, event handlers,
 * iframes — is removed. Plain text (articles written before the editor) comes
 * back as paragraphs, one per line.
 */
export function sanitizeArticleHtml(html: string): string {
  if (!html) return "";

  if (isPlainText(html)) {
    return html
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `<p>${escapeText(line)}</p>`)
      .join("");
  }

  const out: string[] = [];
  const open: string[] = [];
  const closeTop = () => out.push(`</${open.pop()}>`);

  for (const token of tokenize(html)) {
    if (token.type === "text") {
      out.push(escapeText(token.value));
      continue;
    }
    if (!ALLOWED_TAGS.has(token.name)) continue; // the tag goes, its text stays

    if (token.type === "start") {
      if (BLOCK_TAGS.has(token.name) && open[open.length - 1] === "p") closeTop();
      if (token.name === "li" && open[open.length - 1] === "li") closeTop();
      if (VOID_TAGS.has(token.name)) {
        out.push(`<${token.name}>`);
        continue;
      }
      out.push(`<${token.name}${attributesFor(token.name, token.attrs)}>`);
      open.push(token.name);
      continue;
    }

    // End tag: close up to the matching open element; a stray one is ignored.
    if (VOID_TAGS.has(token.name)) continue;
    const at = open.lastIndexOf(token.name);
    if (at === -1) continue;
    while (open.length > at) closeTop();
  }
  while (open.length > 0) closeTop();

  return out.join("");
}

/**
 * Strip every tag and condense whitespace — used for list-card previews and
 * meta descriptions, where we want a plain-text excerpt of an HTML article.
 * The result is plain text (entities decoded), for rendering as text.
 */
export function stripHtmlToText(html: string): string {
  if (!html) return "";
  const text = tokenize(html)
    .map((token) => (token.type === "text" ? token.value : " "))
    .join("");
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}
