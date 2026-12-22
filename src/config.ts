import "dotenv/config";

/**
 * Environment access. Everything is read lazily through functions so tests and
 * scripts can change process.env after import.
 */
const num = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

let missingProductionMongoUriLogged = false;

export const config = {
  port: () => num(process.env.PORT, 4000),
  mongoUri: (): string | undefined => {
    const uri = process.env.MONGODB_URI?.trim();
    if (uri) return uri;
    if (process.env.NODE_ENV === "production") {
      if (!missingProductionMongoUriLogged) {
        console.error("MONGODB_URI is not set; set it in the hosting environment");
        missingProductionMongoUriLogged = true;
      }
      return undefined;
    }
    return "mongodb://127.0.0.1:27017/twiggy_genie";
  },
  corsOrigins: (): string[] =>
    (process.env.CORS_ORIGIN ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean),
  evalEnabled: () => (process.env.EVAL_ENABLED ?? "true").trim().toLowerCase() !== "false",
  /** Multiplier applied to elapsed real time when computing order status. */
  simSpeed: () => {
    const v = num(process.env.SIM_SPEED, 1);
    return v > 0 ? v : 1;
  },
  tokenTtlHours: () => num(process.env.TOKEN_TTL_HOURS, 24 * 7),
  llmProvider: () => (process.env.LLM_PROVIDER ?? "gemini").trim().toLowerCase(),
  llmApiKey: () => process.env.LLM_API_KEY?.trim() ?? "",
  llmModel: () => process.env.LLM_MODEL?.trim() ?? "",
  llmBaseUrl: () => process.env.LLM_BASE_URL?.trim() ?? "",
  /** USD per 1M tokens, used only for the eval cost estimate. */
  llmPriceInPerM: () => (process.env.LLM_PRICE_IN_PER_M ? num(process.env.LLM_PRICE_IN_PER_M, 0) : undefined),
  llmPriceOutPerM: () => (process.env.LLM_PRICE_OUT_PER_M ? num(process.env.LLM_PRICE_OUT_PER_M, 0) : undefined),
};
