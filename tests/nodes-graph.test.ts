import test from "node:test";
import assert from "node:assert/strict";
import {
  addDirectedEdge,
  dependenciesForNode,
  hasDependencyPath,
  migrateLegacyEdges,
  moveGraphNode,
  readyNodeIds,
  removeNodeEdges,
  topologicalNodeIds
} from "../src/nodes/graph";

test("legacy symmetric links migrate into one reference edge", () => {
  const edges = migrateLegacyEdges([
    { id: "a", x: 0, y: 0, connections: ["b"] },
    { id: "b", x: 1, y: 1, connections: ["a"] }
  ]);
  assert.equal(edges.length, 1);
  assert.equal(edges[0].type, "reference");
});

test("directed edges preserve direction and avoid duplicates", () => {
  const first = addDirectedEdge([], "terminal", "browser", "dependency");
  const second = addDirectedEdge(first, "terminal", "browser", "dependency");
  assert.equal(second.length, 1);
  assert.deepEqual(dependenciesForNode(second, "browser"), ["terminal"]);
});

test("dependencies become runnable only after their source completes", () => {
  const edges = addDirectedEdge([], "terminal", "browser", "dependency");
  const nodes = [
    { id: "terminal", execution: { status: "running" } },
    { id: "browser", execution: { status: "idle" } }
  ];
  assert.deepEqual(readyNodeIds(nodes, edges), []);
  nodes[0].execution.status = "completed";
  assert.deepEqual(readyNodeIds(nodes, edges), ["browser"]);
});

test("topological ordering detects cycles and edge cleanup follows node deletion", () => {
  let edges = addDirectedEdge([], "a", "b");
  edges = addDirectedEdge(edges, "b", "c");
  assert.deepEqual(topologicalNodeIds(["a", "b", "c"], edges), ["a", "b", "c"]);
  assert.throws(() => topologicalNodeIds(["a", "b"], addDirectedEdge(addDirectedEdge([], "a", "b"), "b", "a")), /cycle/i);
  assert.equal(removeNodeEdges(edges, "b").length, 0);
});

test("dependency path checks include transitive ancestors", () => {
  let edges = addDirectedEdge([], "terminal-a", "browser", "dependency");
  edges = addDirectedEdge(edges, "browser", "terminal-b", "dependency");
  assert.equal(hasDependencyPath(edges, "terminal-a", "terminal-b"), true);
  assert.equal(hasDependencyPath(edges, "terminal-b", "terminal-a"), false);
});

test("node movement changes only the requested position", () => {
  const result = moveGraphNode([{ id: "a", x: 1, y: 2 }, { id: "b", x: 3, y: 4 }], "a", 22, 33);
  assert.deepEqual(result.map((node) => [node.x, node.y]), [[22, 33], [3, 4]]);
});
