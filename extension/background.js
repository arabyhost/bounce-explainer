// The button in the message header works only while a returned message is open.

import { mayBeBounce } from "./lib/bounce.js";

const action = messenger.messageDisplayAction;

messenger.messageDisplay.onMessagesDisplayed.addListener((tab, { messages }) => {
  const [message, another] = messages;
  if (message && !another && mayBeBounce(message.author, message.subject)) {
    action.enable(tab.id);
  } else {
    action.disable(tab.id);
  }
});

action.disable();
