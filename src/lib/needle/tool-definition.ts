export type NeedleToolDefinitionInput = {
  cactusName: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type NeedleToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

/** Convert an MCP catalog entry to Needle's { name, description, parameters } contract. */
export function toNeedleToolDefinition(tool: NeedleToolDefinitionInput): NeedleToolDefinition {
  const parameters = { ...tool.inputSchema };
  delete parameters.$schema;
  if (parameters.type === "object" && parameters.additionalProperties === undefined) {
    parameters.additionalProperties = false;
  }

  return {
    name: tool.cactusName,
    description: tool.description.trim(),
    parameters,
  };
}
