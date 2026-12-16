import { configSchema } from "./config.js";
import { createAppServer } from "./server.js";

const { MCP_ENDPOINT_PATH, PORT } = configSchema.parse(process.env);
const server = createAppServer(MCP_ENDPOINT_PATH).listen(PORT);
process.once("SIGTERM", () => {
  const deadline = setTimeout(() => server.closeAllConnections(), 25_000);
  deadline.unref();
  server.close(() => clearTimeout(deadline));
});
