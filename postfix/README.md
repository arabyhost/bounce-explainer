# postfix-why

Reads the log of a Postfix server and says why mail was refused or late: every cause once, how often, for which domains, and what the owner of the server can do about it.

```
$ postfix-why --since 1d

Refused for good
----------------
   41  There is no mailbox with this name
      To: example.net 30, example.org 9, example.com 2
      Do: Take these addresses off your lists. Many of them in a day hurt the name of your server.
      Said: 550-5.1.1 The email account that you tried to reach does not exist.

    6  Your server's address has no matching name (reverse DNS)
      To: example.edu 6
      Do: Ask whoever gave you the IP address for a PTR record that equals myhostname, and give that name an A
          record back to the same address.
      Said: 550 5.7.25 The IP address sending this message does not have a PTR record setup
```

It knows 22 causes: block lists, missing reverse DNS, SPF, DKIM and DMARC, greylisting, full and closed mailboxes, wrong names, size, attachments, rate limits, TLS, relay log-ins, mail loops, a closed port 25 and others. Everything runs on your server and nothing is sent anywhere.

Guide with every cause explained: https://arabyhost.com/en/guides/postfix-log-why/ (also in Arabic)

## Use it

One Python file, no other packages, Python 3.6 or newer:

```sh
curl -fsSLo /usr/local/bin/postfix-why https://raw.githubusercontent.com/arabyhost/bounce-explainer/main/postfix/postfix-why
chmod 755 /usr/local/bin/postfix-why
postfix-why
```

Without a file it reads `/var/log/mail.log` or `/var/log/maillog`, and on servers without either the journal. The user needs permission to read the log.

| Command | What it does |
| --- | --- |
| `postfix-why /var/log/mail.log*` | reads the older files too, also `.gz` |
| `postfix-why --since 6h` | only the last six hours; also `30m`, `2d`, `1w`, `2026-12-26` |
| `postfix-why --to gmail.com` | only mail to addresses that hold this text |
| `postfix-why --from shop@` | only mail from such senders |
| `postfix-why --addresses` | names every address, not only the domains |
| `postfix-why --lang ar` | answers in Arabic |
| `postfix-why --json` | for a script or a monitoring system |

It reads the usual syslog dates and the newer ISO dates. It counts deliveries, not messages: one message to three people is three deliveries. A mail that was refused at first and arrived later is counted as late, with the time that half of those needed.

## What it does not do

It reads what Postfix sent out, not what it received. It does not change any setting. It judges by the words of the other server, so a server that gives no reason, or a wrong one, ends up under "a reason of its own" or in the wrong place: the answer itself always stands under the cause.

## Tests

`python3 tests/test_postfix_why.py`. Each change is also tried with a real Postfix on Ubuntu, against a mail server that refuses in different ways.

MIT licence. Made by [ArabyHost](https://arabyhost.com). Not affiliated with the Postfix project. Part of the code was written with an AI assistant.
