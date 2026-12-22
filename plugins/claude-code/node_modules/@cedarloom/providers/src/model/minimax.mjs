import { hosted } from "./hosted.mjs";
const minimax = hosted("minimax", "MINIMAX_API_KEY", "https://api.minimax.io/v1", {
  "MiniMaxAI/MiniMax-M3.1-Flash": "MiniMax-M3.1-Flash"
});
export {
  minimax
};
