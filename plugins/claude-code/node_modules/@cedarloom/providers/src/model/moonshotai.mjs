import { hosted } from "./hosted.mjs";
const moonshotai = hosted("moonshotai", "MOONSHOT_API_KEY", "https://api.moonshot.ai/v1", {
  "moonshotai/Kimi-K3.1-Pro": "kimi-k3.1-pro"
});
export {
  moonshotai
};
