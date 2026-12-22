import { hosted } from "./hosted.mjs";
const zai = hosted("zai", "ZHIPU_API_KEY", "https://api.z.ai/api/paas/v4", {
  "zai-org/GLM-5.3": "glm-5.3",
  "zai-org/GLM-5.3-Flash": "glm-5.3-flash"
});
export {
  zai
};
