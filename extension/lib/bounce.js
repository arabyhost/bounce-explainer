// Finds out whether a message says that mail came back, for whom, and why.

import { decodeHeader, leaves, parseHeaders, parseMessage, partText } from "./mime.js";

// The senders that mail servers use for these messages.
const SENDER = /mailer-daemon|postmaster|mail delivery (?:sub)?system|microsoftexchange|mdaemon|mail-?daemon/i;
const SUBJECT =
  /undeliver|deliver(?:y|ed) (?:status|fail|has fail|problem|incomplete|delay)|mail delivery|returned mail|failure notice|returning message to sender|message (?:could )?not (?:be )?delivered|unzustellbar|nicht zugestellt|non remis|[ée]chec de (?:la )?remise|no se (?:puede|pudo) entregar|تعذر التسليم|لم يتم تسليم/i;

const ADDRESS = /[^\s<>()[\]:;,"'|]+@[a-z0-9\u0080-\uffff][a-z0-9.\u0080-\uffff-]*[a-z0-9\u0080-\uffff]/i;
const REPLY = /\b[45]\d\d[ -]/;
const ENHANCED = /\b([45]\.\d{1,3}\.\d{1,3})\b/;

// The first rule that fits gives the reason, so the exact ones come before the broad ones.
const RULES = [
  ["nodomain", /account or domain may not exist, they may be blacklisted|\bNXDOMAIN\b/i],
  ["hostlimit", /exceeded the max (?:emails|defers|messages)|max defers and failures per hour/i],
  ["routing", /lowest[- ]numbered MX record points to local host|MX (?:host )?points? to (?:local|itself)|mail for \S+ loops back to myself/i],
  ["loop", /too many hops|(?:mail|delivery|forwarding|mail forwarding) loop|hop count exceeded|routing loop|\b[45]\.4\.6\b|\b5\.4\.14\b/i],
  ["blocklist", /spamhaus|spamcop|barracuda|sorbs|blocklist|block list|black ?list|\bDNSBL\b|\bRBL\b|S31[45]0|blocked using|\b5\.7\.(?:511|60[6-9]|6[1-4]\d)\b|(?:poor|low|bad) (?:ip )?reputation|reputation of the sending/i],
  ["ptr", /\b[45]\.7\.25\b|\bPTR\b|reverse (?:dns|hostname|lookup)|cannot find your (?:reverse )?hostname|\brDNS\b/i],
  ["auth", /\bDMARC\b|\bDKIM\b|\bSPF\b|\b[45]\.7\.(?:2[0-4679]|30|515)\b|unauthenticated (?:email|mail|sender)|sender (?:is )?not authenticated/i],
  ["attachment", /(?:file|attachment)s? (?:type )?(?:is |are |was |were )?(?:not (?:allowed|accepted)|blocked|prohibited|rejected|banned)|blocked (?:file|attachment)|content presents a potential security|prohibited (?:file|attachment)|executable (?:file|content|attachment)/i],
  ["full", /\b[45]\.2\.2\b|over ?quota|quota (?:is )?(?:exceeded|full)|exceeded (?:its |the |their )?(?:storage|quota|mailbox)|mailbox (?:is )?full|out of (?:storage|space)|insufficient (?:system )?storage|not enough (?:disk )?space/i],
  ["size", /\b5\.3\.4\b|\b5\.2\.3\b|(?:message|mail|size|file).{0,40}(?:too (?:large|big)|exceed(?:s|ed)?)|exceeds? (?:the )?(?:maximum|size)|maximum (?:message )?size/i],
  ["sender", /sender verif(?:y|ication)|sender (?:address )?rejected|\b[45]\.1\.[78]\b|(?:domain of )?sender (?:address )?(?:domain )?\S* ?(?:does not (?:exist|resolve)|not found)/i],
  ["relay", /relay(?:ing)? (?:access )?(?:is )?(?:denied|not (?:permitted|allowed)|prohibited)|not permitted to relay|unable to relay|smtp auth(?:entication)? (?:is )?required|\b5\.7\.0 authentication required/i],
  ["restricted", /\b5\.7\.(?:12[4-9]|13[3-6])\b|RESOLVER\.RST|(?:not (?:allowed|authori[sz]ed|permitted)|permission) to (?:send|post)|only accepts? (?:mail|messages) from|members? only|senders? (?:are|is) allowed/i],
  ["rate", /\b[45]\.4\.5\b|\b4\.7\.28\b|rate limit|too many (?:messages|recipients|emails|connections|mails)|(?:daily|hourly|sending) (?:user )?(?:sending )?(?:limit|quota)|limit (?:was |has been )?(?:exceeded|reached)|throttl/i],
  ["tls", /STARTTLS|TLS (?:is )?(?:required|negotiation|handshake)|encryption (?:is )?required|certificate (?:verif|expired|mismatch)/i],
  ["greylist", /gr[ea]y-?list|temporarily deferred.{0,40}later|try again (?:later|in )/i],
  ["disabled", /\b[45]\.2\.1\b|(?:mailbox|account|user|address|recipient).{0,40}(?:disabled|inactive|suspended|deactivated|closed|discontinued|locked)|no longer (?:active|in use|available|exists)/i],
  ["nodomain", /unrouteable address|all relevant MX records point to non-existent hosts|domain (?:name )?(?:was |is )?not found|(?:host|domain)(?: name| or domain name)? (?:was |is )?(?:not found|does ?n.t exist|does not exist|unknown)|(?:unknown|no such) (?:host|domain)|null ?MX|no SMTP service|does not accept (?:e?mail|messages)|\b5\.1\.2\b|\b5\.4\.4\b|couldn.t be found|has no (?:mx|mail)/i],
  ["nouser", /\b5\.1\.(?:0|1|3|6|10)\b|(?:no such|unknown|invalid|non-?existent) (?:user|recipient|mailbox|address|local)|(?:user|recipient|mailbox|address|account).{0,60}(?:unknown|not found|does ?n.t exist|does not exist|unavailable|not exist|invalid|no mailbox|not listed)|RecipientNotFound|no mailbox|recipient address rejected|does ?n.t have an? \S+ account|not a (?:valid|known) (?:user|mailbox|recipient)|address not found/i],
  ["spam", /\bspam\b|unsolicited|junk|content (?:was |is )?(?:rejected|refused)|message (?:was )?(?:rejected|refused|blocked)|\bpolicy\b|virus|phishing|\b5\.7\.\d+\b|access denied|not accepted/i],
  ["unreachable", /timed? ?out|connection (?:refused|reset|dropped|lost)|retry time(?:out)?|(?:could not|couldn.t|unable to|cannot) (?:be )?(?:connect|reach)|no route to host|(?:host|network|server) (?:is )?(?:unreachable|down|not respond)|\b[45]\.4\.[1-37]\b|not respond/i],
];

export const REASONS = [...new Set(RULES.map(([reason]) => reason)), "unknown"];

/** A quick look at the sender and the subject, before the whole message is read. */
export function mayBeBounce(author, subject) {
  return SENDER.test(author ?? "") || SUBJECT.test(subject ?? "");
}

/** The key of the reason that fits what the server said. */
export function reasonFor(words, status = "") {
  const text = `${words} ${status}`.replace(/\s+/g, " ");
  return RULES.find(([, rule]) => rule.test(text))?.[0] ?? "unknown";
}

function cleanAddress(value = "") {
  return (ADDRESS.exec(value.replace(/^[^;]*;/, "")) ?? ADDRESS.exec(value))?.[0] ?? "";
}

// The part of the message that mail servers write for programs (RFC 3464).
function fromReport(text) {
  return text
    .split(/\r?\n[ \t]*\r?\n/)
    .map(parseHeaders)
    .filter((fields) => fields.has("final-recipient") || fields.has("original-recipient"))
    .map((fields) => {
      const field = (name) => fields.get(name)?.[0] ?? "";
      const words = field("diagnostic-code").replace(/^\s*(?:smtp|x-[\w-]+)\s*;\s*/i, "").replace(/\s+/g, " ").trim();
      const inWords = ENHANCED.exec(words)?.[1];
      const status = ENHANCED.exec(field("status"))?.[1] ?? "";
      return {
        address: cleanAddress(field("original-recipient")) || cleanAddress(field("final-recipient")),
        action: field("action").toLowerCase().split(/[\s;(]/)[0],
        // Some servers write 5.0.0 here and the exact number in their words.
        status: /^[45]\.0\.0$/.test(status) || !status ? inWords ?? status : status,
        words,
      };
    });
}

// Older servers write only for people: the address, then what went wrong.
function fromWords(text) {
  const found = [];
  const blocks = text.split(/\r?\n[ \t]*\r?\n/);
  blocks.forEach((block, i) => {
    const line = block.trim();
    const first = line.split(/\r?\n/)[0].trim();
    const address = ADDRESS.exec(first)?.[0];
    if (!address || !/^<?[^\s<>]+@[^\s<>]+>?:?$/.test(first.replace(/\s*\(.*\)$/, ""))) {
      return;
    }
    let words = line.slice(line.indexOf("\n") + 1);
    if (!line.includes("\n")) {
      words = blocks[i + 1] ?? "";
    }
    words = words.replace(/\s+/g, " ").trim();
    found.push({ address, action: "", status: ENHANCED.exec(words)?.[1] ?? "", words });
  });
  return found;
}

function textOf(html) {
  return html
    .replace(/<(style|script|title)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|h\d|li)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&");
}

function original(parts) {
  const part = parts.find(({ type }) => /^(?:message\/(?:rfc822|global)|text\/rfc822-headers|message\/global-headers)$/.test(type));
  if (!part) {
    return null;
  }
  const headers = parseHeaders(partTextBinary(part).split(/\r?\n\r?\n/)[0]);
  const first = (name) => decodeHeader(headers.get(name)?.[0] ?? "").trim();
  return { subject: first("subject"), from: cleanAddress(first("from")), date: first("date") };
}

// Headers keep their own encoding, so they are read before any character set.
function partTextBinary(part) {
  return part.body.replace(/^(?:\r?\n)+/, "");
}

/**
 * Reads a message that came back.
 *
 * @param {string} binary The message, one character for each byte.
 * @returns {{recipients: {address: string, reason: string, delayed: boolean, status: string, words: string}[],
 *   original: {subject: string, from: string, date: string} | null} | null}
 *   Nothing when the message is not about mail that came back.
 */
export function explain(binary) {
  const message = parseMessage(binary);
  const from = decodeHeader(message.headers.get("from")?.[0] ?? "");
  const subject = decodeHeader(message.headers.get("subject")?.[0] ?? "");
  const parts = leaves(message);
  const reports = parts.filter(({ type }) => /^message\/(?:global-)?delivery-status$/.test(type));
  if (!reports.length && !mayBeBounce(from, subject)) {
    return null;
  }

  const plain = parts.filter(({ type }) => type === "text/plain").slice(0, 2).map(partText).join("\n\n");
  const readable = plain.trim() || parts.filter(({ type }) => type === "text/html").slice(0, 1).map((p) => textOf(partText(p))).join("");
  // Some servers add the message that came back below the text: that part is not about the reason.
  const note = readable.split(/\r?\n-{2,}[^\n]*(?:copy of|original message|returned message|below this line)[^\n]*/i)[0];

  let found = reports.flatMap((part) => fromReport(partText(part)));
  const said = fromWords(note);
  if (!found.length) {
    found = said;
  }
  if (!found.length && REPLY.test(note) && ADDRESS.test(note)) {
    const at = note.search(REPLY);
    const words = note.slice(at).split(/\r?\n[ \t]*\r?\n/)[0].replace(/\s+/g, " ").trim();
    found = [{ address: ADDRESS.exec(note)[0], action: "", status: ENHANCED.exec(words)?.[1] ?? "", words }];
  }

  const late = /\bdelay|still (?:be )?(?:try|retr)|will (?:be )?(?:retr|try again|keep trying)|not yet been delivered/i;
  const recipients = found
    .filter(({ action }) => !/^(?:delivered|relayed|expanded)$/.test(action))
    .map(({ address, action, status, words }) => {
      const near = said.find((other) => other.address.toLowerCase() === address.toLowerCase())?.words ?? "";
      let reason = reasonFor(words, status);
      if (reason === "unknown" || (!words && near)) {
        reason = reasonFor(`${words} ${near}`, status);
      }
      if (reason === "unknown" && found.length === 1) {
        reason = reasonFor(note, status);
      }
      return {
        address,
        reason,
        delayed: action === "delayed" || (!action && late.test(`${subject} ${note.slice(0, 1500)}`)),
        status,
        words: (words || near).slice(0, 1200),
      };
    });
  return recipients.length ? { recipients, original: original(parts) } : null;
}
