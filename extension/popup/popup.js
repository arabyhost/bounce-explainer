// Shows why the open message came back, one address after the other.

import { explain } from "../lib/bounce.js";
import { fromBytes } from "../lib/mime.js";

// The report stands at the start. A large attachment that came back with it is not read.
const LIMIT = 4 * 1024 * 1024;

const text = (key, ...values) => messenger.i18n.getMessage(key, values);
const answer = document.getElementById("answer");

document.documentElement.lang = messenger.i18n.getUILanguage();
document.documentElement.dir = text("@@bidi_dir");

async function openMessage() {
  const [tab] = await messenger.tabs.query({ active: true, currentWindow: true });
  const { messages } = await messenger.messageDisplay.getDisplayedMessages(tab.id);
  const file = await messenger.messages.getRaw(messages[0].id);
  return fromBytes(new Uint8Array(await file.slice(0, LIMIT).arrayBuffer()));
}

function paragraph(className, words) {
  const element = document.createElement("p");
  element.className = className;
  element.textContent = words;
  return element;
}

function card({ address, reason, delayed, status, words }) {
  const article = document.getElementById("recipient").content.cloneNode(true).firstElementChild;
  const put = (selector, value) => {
    article.querySelector(selector).textContent = value;
  };
  put(".address", address);
  put(".state", text(delayed ? "delayed" : "returned"));
  put("h1", text(`title_${reason}`));
  put(".why", text(`why_${reason}`));
  put(".do-label", text("whatToDo"));
  put(".do", text(`do_${reason}`));
  article.classList.toggle("delayed", delayed);
  if (delayed) {
    put(".note", text("delayedNote"));
  } else {
    article.querySelector(".note").remove();
  }

  const said = [status && !words.includes(status) ? status : "", words].filter(Boolean).join(" ");
  if (!said) {
    article.querySelector("details").remove();
    return article;
  }
  put("summary", text("serverSaid"));
  put("pre", said);
  put("button", text("copy"));
  article.querySelector("details").open = reason === "unknown";
  article.querySelector("button").addEventListener("click", async ({ target }) => {
    await navigator.clipboard.writeText(`${address}\n${said}`);
    target.textContent = text("copied");
  });
  return article;
}

try {
  const result = explain(await openMessage());
  if (result) {
    if (result.original?.subject) {
      answer.append(paragraph("subject", text("subject", result.original.subject)));
    }
    answer.append(...result.recipients.map(card));
  } else {
    answer.append(paragraph("empty", text("nothing")));
  }
} catch (error) {
  console.error(error);
  answer.append(paragraph("empty", text("trouble")));
}
