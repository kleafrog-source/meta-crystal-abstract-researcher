import dagre from "@dagrejs/dagre";
import { actionSpec, type EditorGraph } from "./adapter";
import type { AutomationStageDefinition } from "@/lib/am-stage-automation/contracts";

const EXTERNAL_NODE_WIDTH = 224;
const OPERATION_NODE_WIDTH = 256;

function nodeDimensions(node: EditorGraph["nodes"][number], stages: AutomationStageDefinition[]) {
  if (node.type === "external") return { width: EXTERNAL_NODE_WIDTH, height: 144 };
  const spec = actionSpec(node.stage.actionId, node.stage, stages);
  const inputRows = Math.max(1, spec.inputs.length) + 1 + Number(spec.needsAudio);
  const outputRows = Math.max(1, spec.outputs.length) + 1;
  return {
    width: OPERATION_NODE_WIDTH,
    height: Math.max(176, 66 + inputRows * 21 + outputRows * 21),
  };
}

/** Computes a readable left-to-right layered layout for a typed Automation graph. */
export function layoutAutomationGraph(graph: EditorGraph, stages: AutomationStageDefinition[]) {
  if (!graph.nodes.length) return {};

  const layoutGraph = new dagre.graphlib.Graph({ multigraph: true }).setDefaultEdgeLabel(() => ({}));
  layoutGraph.setGraph({
    rankdir: "LR",
    ranker: "network-simplex",
    nodesep: 44,
    ranksep: 88,
    edgesep: 22,
    marginx: 48,
    marginy: 48,
  });

  const dimensions = new Map<string, { width: number; height: number }>();
  for (const node of graph.nodes) {
    const size = nodeDimensions(node, stages);
    dimensions.set(node.id, size);
    layoutGraph.setNode(node.id, size);
  }
  for (const edge of graph.edges) {
    layoutGraph.setEdge(edge.from, edge.to, { weight: edge.kind === "data" ? 2 : 1, minlen: 1 }, edge.id);
  }

  dagre.layout(layoutGraph);

  const points = graph.nodes.map((node) => {
    const size = dimensions.get(node.id)!;
    const point = layoutGraph.node(node.id);
    return { id: node.id, x: point.x - size.width / 2, y: point.y - size.height / 2 };
  });
  const minX = Math.min(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  return Object.fromEntries(points.map(({ id, x, y }) => [id, { x: Math.round(x - minX + 32), y: Math.round(y - minY + 32) }]));
}
