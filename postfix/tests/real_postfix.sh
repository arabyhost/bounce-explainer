#!/bin/bash
# Sends mail through a real Postfix to a server that refuses in different ways, and reads its log.
# For a throw-away Ubuntu machine only: it changes the mail server.
set -eu
cd "$(dirname "$0")/.."
echo "postfix postfix/main_mailer_type select Internet Site" | sudo debconf-set-selections
echo "postfix postfix/mailname string mx.example.com" | sudo debconf-set-selections
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postfix rsyslog > /dev/null
postconf mail_version

python3 - <<'P' &
import asyncio
SAY = {"nobody": "550 5.1.1 The email account that you tried to reach does not exist.", "full": "452 4.2.2 The email account that you tried to reach is over quota",
       "listed": "554 5.7.1 Service unavailable; Client host [203.0.113.7] blocked using zen.spamhaus.org; https://check.spamhaus.org/",
       "relay": "554 5.7.1 Relay access denied", "group": "550 5.7.133 RESOLVER.RST.SenderNotAuthenticatedForGroup; authentication required",
       "name": "450 4.7.25 Client host rejected: cannot find your hostname, [203.0.113.7]"}
came = set()
async def talk(reader, writer):
    async def say(text): writer.write((text + "\r\n").encode()); await writer.drain()
    await say("220 mx.trial.example ESMTP")
    while True:
        line = (await reader.readline()).decode().strip()
        if not line: break
        word = line.upper()
        if word.startswith("EHLO"): await say("250-mx.trial.example"); await say("250 SIZE 20000")
        elif word.startswith("RCPT"):
            who = line.split("<")[1].split("@")[0]
            if who == "grey" and who not in came: came.add(who); await say("450 4.2.0 Greylisted, try again later")
            else: await say(SAY.get(who, "250 2.1.5 OK"))
        elif word == "DATA":
            await say("354 go on")
            while (await reader.readline()).strip() != b".": pass
            await say("250 2.0.0 OK")
        elif word == "QUIT": await say("221 bye"); break
        else: await say("250 2.0.0 OK")
    writer.close()
async def main(): await (await asyncio.start_server(talk, "127.0.0.1", 2525)).serve_forever()
asyncio.run(main())
P
MX=$!; trap 'kill $MX' EXIT

printf 'trial.example smtp:[127.0.0.1]:2525\ndown.example smtp:[127.0.0.1]:2526\n' | sudo tee /etc/postfix/transport > /dev/null; sudo postmap /etc/postfix/transport
sudo postconf -e transport_maps=hash:/etc/postfix/transport myhostname=mx.example.com inet_protocols=ipv4 minimal_backoff_time=3s queue_run_delay=3s
sudo systemctl restart rsyslog postfix; sleep 2
for who in ok nobody full listed relay group name grey down@down.example lost@no-such-domain.invalid; do
  printf 'Subject: %s\n\ntext\n' "$who" | /usr/sbin/sendmail -f '<>' "$(case $who in *@*) echo "$who";; *) echo "$who@trial.example";; esac)"
done
(printf 'Subject: big\n\n'; head -c 40000 /dev/zero | tr '\0' 'x' | fold) | /usr/sbin/sendmail -f '<>' big@trial.example
for _ in $(seq 40); do sudo grep -q 'to=<grey@trial.example>.*status=sent' /var/log/mail.log && break; sudo postqueue -f; sleep 1; done; sleep 1

sudo ./postfix-why
echo '--- causes'
sudo ./postfix-why --json | python3 -c '
import json, sys
said = json.load(sys.stdin)
got = {name: {cause["cause"]: cause["count"] for cause in causes} for name, causes in said["causes"].items()}
want = {"refused": {"nouser": 1, "blocklist": 1, "relay": 1, "restricted": 1, "nodomain": 1, "size": 1}, "trying": {"full": 1, "ptr": 1, "unreachable": 1}, "late": {"greylist": 1}}
print(got)
assert got == want, want
assert said["deliveries"] == 11 and said["sent"] == 1, said["deliveries"]'
echo '--- from the journal, where there is no log file'
sudo mv /var/log/mail.log /var/log/mail.kept
sudo ./postfix-why --since 1h --lang ar | head -4 | tee /tmp/journal
grep -q '^11 ' /tmp/journal
echo 'all right'
