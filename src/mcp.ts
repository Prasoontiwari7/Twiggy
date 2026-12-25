/**
 * Remote MCP server at /mcp (Streamable HTTP, stateless).
 *
 * A fresh McpServer + transport is created for every request, bound to the user
 * resolved from the Authorization header. Tool handlers call the same shared
 * services as REST and Genie.
 */
import { Router, type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { parseBearer, verifyToken } from "./auth";
import { asyncHandler } from "./errors";
import { executeTool, sanitizeToolResult, TOOLS } from "./tools";

export function createMcpServer(userId: string): McpServer {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });

  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        // The tool shapes are plain zod object shapes; the SDK validates input and structuredContent.
        inputSchema: tool.inputShape as never,
        outputSchema: tool.outputShape as never,
      },
      (async (args: Record<string, unknown>) => {
        const { isError, result } = await executeTool(tool.name, userId, args);
        const cleanResult = sanitizeToolResult(result) as Record<string, unknown>;
        const text = JSON.stringify(cleanResult, null, 2);
        return isError
          ? { isError: true, content: [{ type: "text" as const, text }] }
          : { content: [{ type: "text" as const, text }], structuredContent: cleanResult };
      }) as never,
    );
  }
  return server;
}

const jsonRpcError = (res: Response, status: number, code: number, message: string) =>
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });

async function authenticate(req: Request, res: Response): Promise<string | null> {
  const user = await verifyToken(parseBearer(req.header("authorization")));
  if (!user) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie", error="invalid_token", error_description="Missing or invalid bearer token"');
    jsonRpcError(res, 401, -32001, "Unauthorized: provide a valid 'Authorization: Bearer <token>' header.");
    return null;
  }
  return user.id;
}

export const mcpRouter = Router();

mcpRouter.post("/mcp", asyncHandler(async (req, res) => {
  const userId = await authenticate(req, res);
  if (!userId) return;

  const server = createMcpServer(userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] request failed:", err);
    if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error");
  }
}));

// Stateless mode has no sessions and no server-initiated streams, so GET (SSE
// stream) and DELETE (end session) are answered with 405 as the spec allows.
const notAllowed = asyncHandler(async (req: Request, res: Response) => {
  const userId = await authenticate(req, res);
  if (!userId) return;
  res.setHeader("Allow", "POST");
  jsonRpcError(res, 405, -32000, "Method not allowed: this MCP server is stateless; use POST /mcp.");
});
mcpRouter.get("/mcp", notAllowed);
mcpRouter.delete("/mcp", notAllowed);
