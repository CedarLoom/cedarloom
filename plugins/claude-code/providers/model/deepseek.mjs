import { hosted } from "./hosted.mjs";
const deepseek = hosted("deepseek", "DEEPSEEK_API_KEY", "https://api.deepseek.com", {
  "deepseek-ai/DeepSeek-V4-Pro-0813": "deepseek-v4-pro",
  "deepseek-ai/DeepSeek-V4.1-Flash-1214": "deepseek-flash"
});
export {
  deepseek
};
