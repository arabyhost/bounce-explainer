"""Starts Thunderbird with a mailbox and an add-on, and drives it. Needs nothing but Python and Thunderbird."""
import json
import os
import pathlib
import socket
import subprocess
import tempfile
import time

PREFS = {
    "app.donation.eoy.version.viewed": 999,
    "app.update.disabledForTesting": True,
    "datareporting.policy.dataSubmissionEnabled": False,
    "mail.account.account1.server": "server1",
    "mail.accountmanager.accounts": "account1",
    "mail.accountmanager.localfoldersserver": "server1",
    "mail.provider.suppress_dialog_on_startup": True,
    "mail.rights.version": 1,
    "mail.server.server1.directory-rel": "[ProfD]Mail/Local Folders",
    "mail.server.server1.hostname": "Local Folders",
    "mail.server.server1.name": "Local Folders",
    "mail.server.server1.type": "none",
    "mail.server.server1.userName": "nobody",
    "mail.shell.checkDefaultClient": False,
    "mail.spotlight.firstRunDone": True,
    "mailnews.start_page.enabled": False,
    "mailnews.start_page_override.mstone": "ignore",
    "ui.systemUsesDarkTheme": 0,
    "xpinstall.signatures.required": False,
}

SELECT = """
const [folderName, subject, done] = arguments;
(async () => {
  const wait = async (what, check) => {
    for (let i = 0; i < 150; i++) {
      const got = check();
      if (got) return got;
      await new Promise((r) => window.setTimeout(r, 100));
    }
    throw new Error("waited too long for " + what);
  };
  const win = await wait("the window", () => Services.wm.getMostRecentWindow("mail:3pane"));
  win.maximize();
  const pane = await wait("the folders", () => win.gTabmail?.currentAbout3Pane);
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const root = MailServices.accounts.localFoldersServer.rootFolder;
  const folder = await wait("the folder", () => root.subFolders.find((f) => f.name === folderName));
  if (pane.gFolder !== folder) pane.displayFolder(folder.URI);
  const index = await wait("the message", () => {
    const view = pane.gDBView;
    for (let i = 0; view && i < view.rowCount; i++) {
      if (view.getMsgHdrAt(i).mime2DecodedSubject === subject) return i + 1;
    }
  });
  pane.threadTree.selectedIndex = index - 1;
  const message = await wait("the message view", () => {
    const about = pane.messageBrowser?.contentWindow;
    return about?.gMessage?.mime2DecodedSubject === subject && about.document.readyState === "complete" && about;
  });
  const button = await wait("the button", () => message.document.querySelector('[id$="-messageDisplayAction-toolbarbutton"]'));
  await new Promise((r) => window.setTimeout(r, 700));
  done({ label: button.label, enabled: !button.disabled });
})().catch((error) => done({ error: String(error) }));
"""

PRESS = """
const [done] = arguments;
(async () => {
  const win = Services.wm.getMostRecentWindow("mail:3pane");
  const about = win.gTabmail.currentAbout3Pane.messageBrowser.contentWindow;
  for (let i = 0; i < 120; i++) {
    // Pressed again if the window closed, which happens while Thunderbird is still starting
    if (i % 40 === 0) about.document.querySelector('[id$="-messageDisplayAction-toolbarbutton"]').click();
    await new Promise((r) => window.setTimeout(r, 100));
    const popup = [win.document, about.document].map((d) => d.querySelector("browser.webextension-popup-browser")).find(Boolean);
    if (popup?.messageManager && popup.currentURI?.spec.startsWith("moz-extension:")) {
      const text = await new Promise((resolve) => {
        popup.messageManager.addMessageListener("words", ({ data }) => resolve(data));
        const script = "content.setTimeout(() => sendAsyncMessage('words', content.document.body.innerText), 1200)";
        popup.messageManager.loadFrameScript("data:," + encodeURIComponent(script), false);
      });
      return done({ text });
    }
  }
  throw new Error("no window opened");
})().catch((error) => done({ error: String(error) }));
"""

CLOSE = """
const win = Services.wm.getMostRecentWindow("mail:3pane");
const about = win.gTabmail.currentAbout3Pane.messageBrowser.contentWindow;
for (const doc of [win.document, about.document]) {
  for (const panel of doc.querySelectorAll("panel")) panel.hidePopup();
}
"""


class Thunderbird:
    def __init__(self, binary, addon, messages, folder="Inbox"):
        """`messages` are the files of the mailbox, `addon` is the .xpi file."""
        self.folder = folder
        self.profile = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        root = pathlib.Path(self.profile.name)
        prefs = "".join("user_pref(%s, %s);\n" % (json.dumps(k), json.dumps(v)) for k, v in PREFS.items())
        (root / "user.js").write_text(prefs, encoding="utf-8")
        box = root / "Mail" / "Local Folders"
        box.mkdir(parents=True)
        mail = b"".join(b"From - Wed Dec 23 10:00:00 2026\r\n" + pathlib.Path(m).read_bytes() + b"\r\n" for m in messages)
        (box / folder).write_bytes(mail)
        # Without this variable a test may only see the pages of the web
        environment = {**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"}
        self.process = subprocess.Popen([binary, "--marionette", "--no-remote", "--profile", str(root)], env=environment)
        self.id = 0
        self.socket = self.connect()
        self.buffer = b""
        self.receive()
        session = self.send("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {"timeouts": {"script": 60000}}}})
        self.version = session["capabilities"]["browserVersion"]
        self.send("Addon:Install", {"path": str(pathlib.Path(addon).resolve()), "temporary": True})
        self.send("Marionette:SetContext", {"value": "chrome"})

    def connect(self):
        for _ in range(120):
            try:
                return socket.create_connection(("127.0.0.1", 2828), 90)
            except OSError:
                time.sleep(0.5)
        raise SystemExit("Thunderbird did not start")

    def receive(self):
        while b":" not in self.buffer:
            self.buffer += self.socket.recv(65536)
        size, self.buffer = self.buffer.split(b":", 1)
        while len(self.buffer) < int(size):
            self.buffer += self.socket.recv(65536)
        answer, self.buffer = self.buffer[: int(size)], self.buffer[int(size):]
        return json.loads(answer)

    def send(self, command, values=None):
        self.id += 1
        data = json.dumps([0, self.id, command, values or {}]).encode()
        self.socket.sendall(b"%d:%s" % (len(data), data))
        _, _, error, result = self.receive()
        if error:
            raise RuntimeError("%s: %s" % (command, error["message"]))
        return result

    def script(self, words, *args, wait=True):
        command = "WebDriver:ExecuteAsyncScript" if wait else "WebDriver:ExecuteScript"
        result = self.send(command, {"script": words, "args": list(args), "sandbox": "system"})["value"]
        if isinstance(result, dict) and "error" in result:
            raise RuntimeError(result["error"])
        return result

    def select(self, subject):
        """Opens a message and says what its button looks like."""
        return self.script(SELECT, self.folder, subject)

    def press(self):
        """Presses the button and gives the words of the window it opens."""
        return self.script(PRESS)["text"]

    def close_window(self):
        self.script(CLOSE, wait=False)
        time.sleep(0.5)

    def quit(self):
        self.process.terminate()
        self.process.wait(20)
        self.profile.cleanup()
