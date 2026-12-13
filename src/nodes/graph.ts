import type { WorkspaceEdge, EdgeType } from "./types";
export interface PositionedGraphNode { id: string; x: number; y: number; hidden?: boolean; connections?: string[]; }
export function migrateLegacyEdges(nodes: PositionedGraphNode[]): WorkspaceEdge[] {
  const seen = new Set<string>(), result: WorkspaceEdge[] = [];
  for (const node of nodes) for (const targetId of node.connections || []) {
    if (node.id === targetId) continue;
    const key = [node.id, targetId].sort().join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ id: crypto.randomUUID(), sourceNodeId: node.id, destinationNodeId: targetId, sourceHandle: "output", destinationHandle: "input", type: "reference", createdAt: Date.now() });
  }
  return result;
}
export function addDirectedEdge(edges: WorkspaceEdge[], sourceNodeId: string, destinationNodeId: string, type: EdgeType = "dependency"): WorkspaceEdge[] {
  if (!sourceNodeId || !destinationNodeId) throw new Error("Both connection endpoints are required.");
  if (sourceNodeId === destinationNodeId) throw new Error("A node cannot connect to itself.");
  if (edges.some((edge) => edge.sourceNodeId === sourceNodeId && edge.destinationNodeId === destinationNodeId && edge.type === type)) return edges;
  return [...edges, { id: crypto.randomUUID(), sourceNodeId, destinationNodeId, sourceHandle: "output", destinationHandle: "input", type, createdAt: Date.now() }];
}
export function removeNodeEdges(edges: WorkspaceEdge[], nodeId: string): WorkspaceEdge[] {
  return edges.filter((edge) => edge.sourceNodeId !== nodeId && edge.destinationNodeId !== nodeId);
}
export function removeDirectedEdge(edges: WorkspaceEdge[], edgeId: string): WorkspaceEdge[] { return edges.filter((edge) => edge.id !== edgeId); }
export function dependenciesForNode(edges: WorkspaceEdge[], nodeId: string): string[] {
  return edges.filter((edge) => edge.destinationNodeId === nodeId && edge.type === "dependency").map((edge) => edge.sourceNodeId);
}
export function readyNodeIds(nodes: Array<{ id: string; hidden?: boolean; execution?: { status?: string } }>, edges: WorkspaceEdge[]): string[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.filter((node) => !node.hidden && (node.execution?.status === "idle" || !node.execution?.status))
    .filter((node) => dependenciesForNode(edges, node.id).every((id) => byId.get(id)?.execution?.status === "completed"))
    .map((node) => node.id);
}
export function moveGraphNode<T extends PositionedGraphNode>(nodes: T[], nodeId: string, x: number, y: number): T[] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return nodes;
  return nodes.map((node) => node.id === nodeId ? { ...node, x: Math.round(x), y: Math.round(y) } : node);
}
export function topologicalNodeIds(nodeIds: string[], edges: WorkspaceEdge[]): string[] {
  const remaining = new Set(nodeIds), ordered: string[] = [];
  while (remaining.size) {
    const next = [...remaining].find((id) => dependenciesForNode(edges, id).every((dependency) => !remaining.has(dependency) || ordered.includes(dependency)));
    if (!next) throw new Error("The execution graph contains a dependency cycle.");
    ordered.push(next); remaining.delete(next);
  }
  return ordered;
}
