import datetime
import importlib.machinery
import importlib.util
import json
import os
import re
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "..", "postfix-why")
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("postfix_why", TOOL)
why = importlib.util.module_from_spec(importlib.util.spec_from_loader("postfix_why", loader))
loader.exec_module(why)
NOW = datetime.datetime(2026, 12, 30, 12, 0)

# What servers and Postfix itself really say, and the cause a postmaster would name.
SAYINGS = {
    "login": ["SASL authentication failed; server smtp.relay.example[198.51.100.1] said: 535 5.7.8 Error: authentication failed: bad password",
              "SASL authentication failed; cannot authenticate to server smtp.relay.example[198.51.100.1]: no mechanism available"],
    "disk": ["cannot update mailbox /var/mail/root for user root. error writing message: No space left on device"],
    "routing": ["mail for example.net loops back to myself"],
    "loop": ["host mx.a.example[198.51.100.1] said: 554 5.4.14 Hop count exceeded - possible mail loop ATTR34 (in reply to end of DATA command)"],
    "ptr": ["host mx.a.example[198.51.100.1] said: 550 5.7.25 [203.0.113.7] The IP address sending this message does not have a PTR record setup (in reply to end of DATA command)",
            "host mx.a.example[198.51.100.1] said: 450 4.7.25 Client host rejected: cannot find your hostname, [203.0.113.7] (in reply to RCPT TO command)"],
    "auth": ["host mx.a.example[198.51.100.1] said: 550-5.7.26 Your email has been blocked because the sender is unauthenticated. (in reply to end of DATA command)"],
    "attachment": ["host mx.a.example[198.51.100.1] said: 552-5.7.0 This message was blocked because its content presents a potential security issue. (in reply to end of DATA command)"],
    "size": ["message size 39000211 exceeds size limit 26214400 of server mx.a.example[198.51.100.1]"],
    "relay": ["host mx.a.example[198.51.100.1] said: 554 5.7.1 <a@b.example>: Relay access denied (in reply to RCPT TO command)",
              "host smtp.a.example[198.51.100.1] said: 530 5.7.0 Authentication required (in reply to MAIL FROM command)"],
    "rate": ["host mx.a.example[198.51.100.1] said: 421 4.7.28 Our system has detected an unusual rate of unsolicited mail (in reply to end of DATA command)",
             "host mx.a.example[198.51.100.1] said: 452 4.5.3 Too many recipients (in reply to RCPT TO command)"],
    "tls": ["TLS is required, but was not offered by host mx.a.example[198.51.100.1]", "Cannot start TLS: handshake failure", "Server certificate not trusted"],
    "restricted": ["host mx.a.example[198.51.100.1] said: 550 5.7.133 RESOLVER.RST.SenderNotAuthenticatedForGroup; authentication required (in reply to end of DATA command)"],
    "disabled": ["host mx.a.example[198.51.100.1] said: 550 5.2.1 The email account that you tried to reach is inactive (in reply to RCPT TO command)"],
    "nodomain": ["Domain a.example does not accept mail (nullMX)", "Host or domain name not found. Name service error for name=a.example type=A: Host not found"],
    "nouser": ["unknown user: \"bob\"", "host mx.a.example[198.51.100.1] said: 550 5.1.1 <bob@a.example>: Recipient address rejected: User unknown in virtual mailbox table (in reply to RCPT TO command)"],
    "spam": ["host mx.a.example[198.51.100.1] said: 550 High probability of spam (in reply to end of DATA command)"],
    "unreachable": ["connect to mx.a.example[198.51.100.1]:25: Connection refused", "lost connection with mx.a.example[198.51.100.1] while receiving the initial server greeting",
                    "conversation with mx.a.example[198.51.100.1] timed out while sending MAIL FROM", "connect to mx.a.example[2001:db8::1]:25: Network is unreachable"],
    "unknown": ["host mx.a.example[198.51.100.1] said: 550 Requested action not taken (in reply to RCPT TO command)"],
}


class Reasons(unittest.TestCase):
    def test_sayings(self):
        for cause, sayings in SAYINGS.items():
            for said in sayings:
                with self.subTest(said):
                    self.assertEqual(why.reason(said), cause)

    def test_a_host_name_is_not_a_reason(self):
        self.assertEqual(why.reason("host mx.spamhaus-fans.example[198.51.100.1] said: 550 5.1.1 User unknown (in reply to RCPT TO command)"), "nouser")

    def test_every_cause_has_its_words(self):
        names = {name for name, _ in why.RULES} | {"unknown"}
        for lang, words in why.TEXT.items():
            self.assertEqual({k for k in words if k[0] != "_"}, names, lang)
            self.assertEqual({k for k in words if k[0] == "_"}, {k for k in why.TEXT["en"] if k[0] == "_"}, lang)
        self.assertTrue(set(SAYINGS) | {"dns", "blocklist", "full", "sender", "greylist"} >= names)


class Logs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(HERE, "mail.log"), encoding="utf-8") as file:
            cls.lines = file.readlines()
        cls.result = why.summary(why.read(cls.lines, NOW))

    def causes(self, name):
        return {c["cause"]: c["count"] for c in self.result["causes"][name]}

    def test_counts(self):
        self.assertEqual([self.result[k] for k in ("deliveries", "sent", "late", "trying", "refused")], [11, 2, 1, 2, 6])

    def test_causes(self):
        self.assertEqual(self.causes("refused"), {"nouser": 1, "blocklist": 1, "sender": 1, "unreachable": 2, "nodomain": 1})
        self.assertEqual(self.causes("trying"), {"full": 1, "dns": 1})
        self.assertEqual(self.causes("late"), {"greylist": 1})

    def test_wait(self):
        self.assertEqual(self.result["median_wait_seconds"], 912)

    def test_old_stamps_belong_to_last_year(self):
        self.assertEqual(why.moment("Dec 31 23:00:00", datetime.datetime(2027, 1, 2)).year, 2026)

    def test_since(self):
        found = why.read(self.lines, NOW, datetime.datetime(2026, 12, 29, 9, 30))
        self.assertEqual(len(found), 3)

    def test_port_25(self):
        line = "Dec 29 10:00:0%d mx postfix/smtp[1]: AB0011223%d: to=<a@d%d.example>, relay=none, delay=30, delays=0/0/30/0, dsn=4.4.1, status=deferred (connect to d%d.example[198.51.100.%d]:25: Connection timed out)"
        some = [line % (i, i, i, i, i) for i in range(1, 5)]
        self.assertTrue(why.summary(why.read(some, NOW))["port_25_closed"])
        self.assertFalse(why.summary(why.read(some + self.lines, NOW))["port_25_closed"])

    def test_exim_and_noise_are_left_alone(self):
        self.assertEqual(why.read(["2026-12-26 10:00:00 1abc-0001-aa => a@b.example R=x T=y", "", "nonsense", "Dec 24 06:12:01 mx sshd[1]: ABCDEF: to=<a@b>"], NOW), [])

    def test_command(self):
        for lang, word in (("en", "There is no mailbox with this name"), ("ar", "لا يوجد صندوق بهذا الاسم")):
            out = subprocess.run([sys.executable, TOOL, "--lang", lang, "--addresses", os.path.join(HERE, "mail.log")], stdout=subprocess.PIPE, check=True).stdout.decode()
            self.assertIn(word, out)
            self.assertIn("nobody@gmail.example", out)
        out = subprocess.run([sys.executable, TOOL, "--json", "--to", "gmail.example", "-"], input="".join(self.lines).encode(), stdout=subprocess.PIPE, check=True).stdout
        self.assertEqual(json.loads(out)["deliveries"], 2)
        self.assertEqual(subprocess.run([sys.executable, TOOL, "/nowhere/mail.log"], stderr=subprocess.PIPE).returncode, 2)

    def test_no_line_is_wider_than_a_terminal(self):
        for line in why.report(self.result, why.TEXT["en"], False, 92).splitlines():
            self.assertLessEqual(len(re.sub(r"https?://\S+", "", line)), 104, line)


if __name__ == "__main__":
    unittest.main()
