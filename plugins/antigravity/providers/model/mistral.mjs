import { hosted } from "./hosted.mjs";
const mistral = hosted("mistral", "MISTRAL_API_KEY", "https://api.mistral.ai/v1", {
  "mistralai/Mistral-Large-4-1T-A52B": "mistral-large-4"
});
export {
  mistral
};
