// Compatibility exports for app code that imports the Needle catalog module.
// The implementation and allowlist live in tools.ts; Atomic Agent MCP profiles are not used here.
export { getNeedleToolCatalog, getNeedleTool } from "./tools";
export type { NeedleToolDefinition } from "./tools";
