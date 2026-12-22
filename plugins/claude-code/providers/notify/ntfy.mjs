import { notifyUrl, send } from "./url.mjs";
const ntfy = {
  name: "ntfy",
  send: async (text, userFile, log) => {
    const url = notifyUrl(userFile, "ntfy", "ntfy notification", log);
    if (url) await send(url, { method: "POST", body: text }, "ntfy notification", log);
  }
};
export {
  ntfy
};
