"""Opens returned mail in a real Thunderbird and presses the button.

    python3 tests/thunderbird.py /path/to/thunderbird bounce-explainer.xpi
"""
import pathlib
import sys

from marionette import Thunderbird

HERE = pathlib.Path(__file__).parent
MESSAGES = ["exim-blocklist", "postfix-full", "gmail-dmarc", "not-a-bounce"]

thunderbird = Thunderbird(sys.argv[1], sys.argv[2], [HERE / "messages" / (name + ".eml") for name in MESSAGES])
try:
    print("Thunderbird", thunderbird.version)
    button = thunderbird.select("Mail delivery failed: returning message to sender")
    assert button == {"label": "Why did it come back?", "enabled": True}, button
    words = thunderbird.press()
    print(words)
    for part in ["فاتورة طلبك", "omar@example.net", "The server you send from is on a block list", "What the server said"]:
        assert part in words, part
    thunderbird.close_window()

    assert thunderbird.select("Order 1520")["enabled"] is False
    assert thunderbird.select("Undelivered Mail Returned to Sender")["enabled"] is True
    words = thunderbird.press()
    for part in ["hany@example.net", "The mailbox is full", "nour@example.org", "The part after the @ does not receive mail"]:
        assert part in words, part
    print("All is well")
finally:
    thunderbird.quit()
