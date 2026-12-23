import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { REASONS, explain, mayBeBounce, reasonFor } from "../extension/lib/bounce.js";
import { decodeHeader, fromBytes } from "../extension/lib/mime.js";

const read = (name) => explain(fromBytes(readFileSync(new URL(`messages/${name}.eml`, import.meta.url))));
const short = (name) => read(name).recipients.map(({ address, reason, delayed }) => [address, reason, delayed]);

test("Exim, the mail server of cPanel", () => {
  assert.deepEqual(short("exim-no-user"), [["mona@example.net", "nouser", false]]);
  assert.deepEqual(short("exim-blocklist"), [["omar@example.net", "blocklist", false]]);
  assert.deepEqual(short("exim-hosting-limit"), [["sara@example.net", "hostlimit", false]]);
  assert.deepEqual(short("exim-delayed"), [["ali@example.net", "unreachable", true]]);
});

test("the exact number is taken from the words when the report has only 5.0.0", () => {
  assert.equal(read("exim-no-user").recipients[0].status, "5.1.1");
});

test("the message that came back is named, in its own language", () => {
  assert.deepEqual(read("exim-no-user").original, {
    subject: "فاتورة طلبك",
    from: "shop@example.com",
    date: "Wed, 23 Dec 2026 09:59:58 +0200",
  });
});

test("headers in every way of writing them", () => {
  assert.equal(decodeHeader("=?utf-8?Q?Votre_facture_de_d=C3=A9cembre?="), "Votre facture de décembre");
  assert.equal(decodeHeader("=?iso-8859-1?q?D=E9cembre?= =?utf-8?b?2KPZh9mE2Kc=?="), "Décembreأهلا");
  assert.equal(decodeHeader(fromBytes(new TextEncoder().encode("Décembre, أهلا"))), "Décembre, أهلا");
  assert.equal(decodeHeader("Price list"), "Price list");
});

test("Postfix, with two addresses and two reasons", () => {
  assert.deepEqual(short("postfix-full"), [
    ["hany@example.net", "full", false],
    ["nour@example.org", "nodomain", false],
  ]);
  assert.equal(read("postfix-full").original.subject, "Price list");
});

test("Gmail, Microsoft 365 and qmail", () => {
  assert.deepEqual(short("gmail-dmarc"), [["lina@example.net", "auth", false]]);
  assert.deepEqual(short("exchange-group"), [["team@example.net", "restricted", false]]);
  assert.deepEqual(short("qmail-closed"), [["tarek@example.net", "disabled", false]]);
});

test("other mail is left alone", () => {
  assert.equal(read("not-a-bounce"), null);
  assert.equal(read("postmaster-letter"), null);
  assert.equal(explain(""), null);
  assert.equal(mayBeBounce("Mona <mona@example.net>", "Order 1520"), false);
});

// What real servers say, each with the reason it means.
const SAID = [
  ["nouser", "550-5.1.1 The email account that you tried to reach does not exist. Please try double-checking the recipient's email address for typos"],
  ["nouser", "550 No Such User Here"],
  ["nouser", "550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup"],
  ["nouser", "550 5.4.1 Recipient address rejected: Access denied."],
  ["nouser", "554 delivery error: dd This user doesn't have a yahoo.com account (user@yahoo.com) [0]"],
  ["full", "452-4.2.2 The recipient's inbox is out of storage space. Please direct the recipient to"],
  ["full", "mailbox is full: retry timeout exceeded"],
  ["disabled", "550-5.2.1 The email account that you tried to reach is inactive."],
  ["disabled", "554 30 Sorry, your message to user@yahoo.com cannot be delivered. This mailbox is disabled (554.30)."],
  ["blocklist", "550 5.7.1 Unfortunately, messages from [198.51.100.7] weren't sent. Please contact your Internet service provider since part of their network is on our block list (S3140)."],
  ["blocklist", "550-5.7.1 Our system has detected that this message is likely suspicious due to the very low reputation of the sending IP address."],
  ["ptr", "550-5.7.25 The IP address sending this message does not have a PTR record setup"],
  ["ptr", "450 4.7.1 Client host rejected: cannot find your reverse hostname, [198.51.100.7]"],
  ["auth", "550-5.7.26 This mail has been blocked because the sender is unauthenticated. Gmail requires all senders to authenticate with either SPF or DKIM."],
  ["auth", "550 5.7.515 Access denied, sending domain EXAMPLE.COM doesn't meet the required authentication level."],
  ["auth", "550 SPF: 198.51.100.7 is not allowed to send mail from example.com."],
  ["rate", "550-5.4.5 Daily user sending limit exceeded."],
  ["rate", "421-4.7.28 Gmail has detected an unusual rate of unsolicited mail originating from your IP address. To protect our users from spam, mail has been temporarily rate limited."],
  ["hostlimit", "Domain example.com has exceeded the max defers and failures per hour (5/5 (100%)) allowed.  Message discarded."],
  ["size", "552-5.3.4 Your message exceeded Google's message size limits."],
  ["size", "550 5.2.3 RESOLVER.RST.RecipSizeLimit; message too large for this recipient"],
  ["attachment", "552-5.7.0 This message was blocked because its content presents a potential security issue."],
  ["nodomain", "Unrouteable address"],
  ["nodomain", "all relevant MX records point to non-existent hosts"],
  ["nodomain", "The mail server could not deliver mail to user@example.net.  The account or domain may not exist, they may be blacklisted, or missing the proper dns entries."],
  ["loop", "A delivery loop was detected which causes this email to be undeliverable."],
  ["routing", "lowest numbered MX record points to local host"],
  ["sender", "550 Sender verify failed"],
  ["sender", "553 5.1.8 <shop@example.con>... Domain of sender address shop@example.con does not exist"],
  ["relay", "554 5.7.1 <user@example.net>: Relay access denied"],
  ["relay", "550 5.7.54 SMTP; Unable to relay recipient in non-accepted domain"],
  ["restricted", "550 5.7.133 RESOLVER.RST.SenderNotAuthenticatedForGroup; authentication required"],
  ["tls", "530 5.7.0 Must issue a STARTTLS command first"],
  ["greylist", "451 4.7.1 Greylisting in action, please come back later"],
  ["loop", "554 5.4.14 Hop count exceeded - possible mail loop ATTR34"],
  ["spam", "554 5.7.1 [P4] Message blocked due to spam content in the message."],
  ["spam", "550 High probability of spam"],
  ["unreachable", "retry timeout exceeded"],
  ["unreachable", "connect to mx.example.net[203.0.113.10]:25: Connection refused"],
  ["unknown", "550 Administrative prohibition"],
];

test("the reason fits what the server said", () => {
  const wrong = SAID.map(([reason, words]) => [words, reasonFor(words), reason]).filter(([, got, wanted]) => got !== wanted);
  assert.deepEqual(wrong, []);
});

test("every reason has its texts in every language, and nothing is left over", () => {
  const root = new URL("../extension/_locales/", import.meta.url);
  const english = Object.keys(JSON.parse(readFileSync(new URL("en/messages.json", root), "utf8"))).sort();
  for (const reason of REASONS) {
    for (const kind of ["title", "why", "do"]) {
      assert.ok(english.includes(`${kind}_${reason}`), `${kind}_${reason}`);
    }
  }
  for (const language of readdirSync(root)) {
    const texts = JSON.parse(readFileSync(new URL(`${language}/messages.json`, root), "utf8"));
    assert.deepEqual(Object.keys(texts).sort(), english, language);
    assert.ok(Object.values(texts).every(({ message }) => message.trim()), language);
  }
});
