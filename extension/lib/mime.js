// A small reader for the parts of an email message (RFC 2045 to 2047).
// It works on a "binary string": one character for each byte of the file.

const DEPTH = 6;

/** Turns the bytes of a message into a binary string. */
export function fromBytes(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return text;
}

function toBytes(binary) {
  return Uint8Array.from(binary, (c) => c.charCodeAt(0) & 255);
}

function decodeCharset(binary, charset) {
  try {
    return new TextDecoder(charset || "utf-8").decode(toBytes(binary));
  } catch {
    return new TextDecoder("utf-8").decode(toBytes(binary));
  }
}

function fromBase64(text) {
  try {
    return atob(text.replace(/[^A-Za-z0-9+/]/g, ""));
  } catch {
    return "";
  }
}

function fromQuotedPrintable(text) {
  return text
    .replace(/[ \t]+$/gm, "")
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Reads encoded words such as =?utf-8?B?...?= in a header. */
export function decodeHeader(value) {
  const joined = value.replace(/(\?=)\s+(=\?)/g, "$1$2");
  const words = joined.replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, kind, text) => {
    const binary = kind.toLowerCase() === "b" ? fromBase64(text) : fromQuotedPrintable(text.replace(/_/g, " "));
    return decodeCharset(binary, charset.split("*")[0]);
  });
  // A header may also carry UTF-8 as it is (RFC 6532).
  return /[\x80-\xff]/.test(words) && !/[^\x00-\xff]/.test(words) ? decodeCharset(words, "utf-8") : words;
}

/** Splits "Name: value" lines, with their folded lines, into a map of lists. */
export function parseHeaders(text) {
  const headers = new Map();
  for (const line of text.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      const name = line.slice(0, colon).trim().toLowerCase();
      headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()]);
    }
  }
  return headers;
}

function parseContentType(value) {
  const type = (value.split(";")[0] || "text/plain").trim().toLowerCase();
  const params = {};
  for (const [, name, quoted, plain] of value.matchAll(/;\s*([\w*-]+)\s*=\s*(?:"([^"]*)"|([^;\s]+))/g)) {
    params[name.toLowerCase()] = quoted ?? plain;
  }
  return { type, params };
}

// The empty line that ends the headers may be the very first line of a part.
function splitHead(text) {
  if (/^\r?\n/.test(text)) {
    return ["", text.replace(/^\r?\n/, "")];
  }
  const gap = /\r?\n\r?\n/.exec(text);
  return gap ? [text.slice(0, gap.index), text.slice(gap.index + gap[0].length)] : [text, ""];
}

/** Reads one message, or one part of a message, with everything inside it. */
export function parseMessage(binary, depth = 0) {
  const [head, body] = splitHead(depth ? binary : binary.replace(/^(?:\r?\n)+/, ""));
  const headers = parseHeaders(head);
  const { type, params } = parseContentType(headers.get("content-type")?.[0] ?? "text/plain");
  const part = { headers, type, params, body, parts: [] };

  if (depth < DEPTH && type.startsWith("multipart/") && params.boundary) {
    const mark = params.boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const inside = body.split(new RegExp(`(?:^|\\n)--${mark}--`))[0];
    part.parts = inside
      .split(new RegExp(`(?:^|\\r?\\n)--${mark}[ \\t]*(?=\\r?\\n|$)`))
      .slice(1)
      .map((piece) => parseMessage(piece.replace(/^\r?\n/, ""), depth + 1));
  }
  return part;
}

/** The text of a part, decoded. */
export function partText(part) {
  const encoding = (part.headers.get("content-transfer-encoding")?.[0] ?? "").toLowerCase();
  let binary = part.body;
  if (encoding.startsWith("base64")) {
    binary = fromBase64(binary);
  } else if (encoding.startsWith("quoted-printable")) {
    binary = fromQuotedPrintable(binary);
  }
  return decodeCharset(binary, part.params.charset);
}

/** Every part of a message that is not a container, from top to bottom. */
export function leaves(part) {
  return part.parts.length ? part.parts.flatMap(leaves) : [part];
}
