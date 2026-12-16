import { sharepointTools } from "./tools/sharepoint.tool.js";
import { onedriveTools } from "./tools/onedrive.tool.js";
import { plannerTools } from "./tools/planner.tool.js";
import { teamsTools } from "./tools/teams.tool.js";
import { calendarTools } from "./tools/calendar.tool.js";
import { z } from "zod";
import { mailTools } from "./tools/mail.tool.js";

export const apps = {
  "/sharepoint/mcp": sharepointTools,
  "/onedrive/mcp": onedriveTools,
  "/planner/mcp": plannerTools,
  "/teams/mcp": teamsTools,
  "/calendar/mcp": calendarTools,
  "/mail/mcp": mailTools,
};
export const configSchema = z.object({
  MCP_ENDPOINT_PATH: z.enum(Object.keys(apps) as [keyof typeof apps, ...(keyof typeof apps)[]]),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});
