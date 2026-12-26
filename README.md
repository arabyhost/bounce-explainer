# Bounce Explainer for Thunderbird

Mail that comes back brings a message written for servers. This add-on for [Thunderbird](https://www.thunderbird.net/) puts a button in that message. Press it and you read, in plain words, for which address the mail came back, why, and what to do about it.

![The window that explains why a message came back](docs/window.png)

- It knows 20 reasons: a wrong address, a full mailbox, a closed one, a block list, SPF, DKIM and DMARC, a missing PTR record, an attachment that is not accepted, a hosting account that reached its hourly limit, and more.
- It reads the reports of Exim (the mail server of cPanel), Postfix, Gmail, Microsoft 365, Exchange and qmail.
- When several addresses failed, each one has its own reason.
- It tells mail that came back from mail that is still being tried.
- The server's own words stay one click away, with a button that copies them for your mail provider.
- English, Arabic, French and German.

## Privacy

The add-on reads only the message you open, on your computer, and only when you press the button. It connects to nothing, stores nothing and sends nothing. Its only permission is “Read your email messages”, because the report is inside the message.

## Install

Get `bounce-explainer.xpi` from the [releases](https://github.com/arabyhost/bounce-explainer/releases). In Thunderbird open **Settings**, then **Add-ons and Themes**, press the gear and choose **Install Add-on From File**. It needs Thunderbird 128 or later.

## How it finds the reason

1. The part of the report that mail servers write for programs ([RFC 3464](https://www.rfc-editor.org/rfc/rfc3464)) gives the address, the status code and the server's words.
2. If a server sends no such part, the text for people is read instead.
3. The words and the code are compared with the rules in [`extension/lib/bounce.js`](extension/lib/bounce.js). The first rule that fits gives the reason, and exact ones come before broad ones.

If a message gets the wrong reason, open an issue with the server's words. Please remove the addresses first.

## For the owner of a mail server

[`postfix`](postfix) holds `postfix-why`, which does the same for a whole server: it reads the log of Postfix and says, for every cause, how many messages were refused or late, for which domains, and what to do. The guide: https://arabyhost.com/en/guides/postfix-log-why/

## Work on it

There is nothing to build. The folder `extension` is the add-on, and an `.xpi` file is that folder in a zip.

```sh
node --test tests/*.test.js
cd extension && zip -r ../bounce-explainer.xpi .
python3 tests/thunderbird.py /path/to/thunderbird bounce-explainer.xpi
```

The last line starts a real Thunderbird with a new profile, opens returned mail and presses the button. It runs for every change on Thunderbird 128, the current ESR and the current release.

---

Made by [ArabyHost](https://arabyhost.com/en/), a web and email host for Egypt and the Arab world, where returned mail is one of the most common questions. Written with the help of an AI assistant and tested in Thunderbird. MIT licence. Thunderbird is a trademark of the Mozilla Foundation, which has no part in this add-on.
