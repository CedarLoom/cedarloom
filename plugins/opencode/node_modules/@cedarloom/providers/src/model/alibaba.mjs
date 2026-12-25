import { hosted } from "./hosted.mjs";
const alibaba = hosted("alibaba", "DASHSCOPE_API_KEY", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", {
  "Qwen/Qwen4-35B-A3B": "qwen4-35b-a3b"
});
export {
  alibaba
};
