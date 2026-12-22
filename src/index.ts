import cors from "cors";
import express, { type ErrorRequestHandler, type Express, type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { config } from "./config";
import { connectDb, disconnectDb, isDbReady, mongoose } from "./db";
import { AppError } from "./errors";
import { genieRouter } from "./genie";
import { mcpRouter } from "./mcp";
import { router } from "./routes";

export function createApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  const allowed = config.corsOrigins();
  app.use(
    cors({
      // No CORS_ORIGIN configured: reflect any origin (tokens are bearer-only, no cookies).
      origin: (origin, cb) => cb(null, !origin || allowed.length === 0 || allowed.includes(origin.replace(/\/$/, ""))),
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type", "Accept", "Mcp-Protocol-Version", "Mcp-Session-Id", "Last-Event-ID"],
      exposedHeaders: ["WWW-Authenticate", "Mcp-Session-Id"],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: "256kb" }));

  const health = (_req: Request, res: Response) => {
    // Liveness: always 200 so the process stays up while MongoDB (re)connects.
    res.json({ status: "ok", db: isDbReady() ? "connected" : "connecting", uptimeSeconds: Math.round(process.uptime()) });
  };
  app.get("/health", health);
  app.get("/api/health", health);

  // Everything else needs the database.
  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (isDbReady()) return next();
    res.status(503).json({ error: "service_unavailable", message: "Database is not connected yet. Retry shortly." });
  };

  app.use("/mcp", requireDb);
  app.use(mcpRouter);
  app.use("/api", requireDb, router);
  app.use("/api", requireDb, genieRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found", message: "Route not found." });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    if (err instanceof ZodError) {
      const message = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
      res.status(400).json({ error: "invalid_input", message });
      return;
    }
    const typed = err as { type?: string; status?: number; name?: string };
    if (typed.type === "entity.parse.failed") {
      res.status(400).json({ error: "invalid_json", message: "Request body is not valid JSON." });
      return;
    }
    if (typed.type === "entity.too.large") {
      res.status(413).json({ error: "payload_too_large", message: "Request body is too large." });
      return;
    }
    if (typed.name === "ValidationError" || typed.name === "CastError") {
      res.status(400).json({ error: "invalid_input", message: "Request contains invalid values." });
      return;
    }
    console.error("[error]", err);
    res.status(500).json({ error: "internal_error", message: "Something went wrong on our side." });
  };
  app.use(errorHandler);

  return app;
}

export const app = createApp();

async function connectWithRetry(uri: string): Promise<void> {
  let delay = 2000;
  for (;;) {
    try {
      await connectDb(uri);
      console.log("[db] connected to MongoDB");
      return;
    } catch (err) {
      console.error(`[db] connection failed (${err instanceof Error ? err.message : err}); retrying in ${delay / 1000}s`);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 30_000);
      await mongoose.disconnect().catch(() => undefined);
    }
  }
}

function start(): void {
  const port = config.port();
  if (config.llmProvider() !== "mock" && !config.llmApiKey()) {
    console.warn("[llm] LLM_API_KEY is not set; Genie requests will return 503 llm_not_configured");
  }
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`[http] Twiggy Genie listening on 0.0.0.0:${port}`);
  });
  const mongoUri = config.mongoUri();
  if (mongoUri) void connectWithRetry(mongoUri);

  const shutdown = (signal: string) => {
    console.log(`[http] ${signal} received, shutting down`);
    server.close(() => {
      void disconnectDb().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (process.env.NODE_ENV !== "test") start();
