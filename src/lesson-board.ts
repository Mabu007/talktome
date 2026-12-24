export type LessonLayout = "sequence" | "worked_example" | "comparison" | "concept_map";

type LessonSection = {
  id: string;
  heading: string;
  detail: string;
  kind: "concept" | "step" | "example" | "result" | "question" | "warning";
};

type LessonPosition = { x: number; y: number; width: number; height: number };

const sectionStyles: Record<LessonSection["kind"], { backgroundColor: string; strokeColor: string }> = {
  concept: { backgroundColor: "#e9efff", strokeColor: "#6176ad" },
  step: { backgroundColor: "#fff3dc", strokeColor: "#a87832" },
  example: { backgroundColor: "#f1eaff", strokeColor: "#8264ad" },
  result: { backgroundColor: "#e7f6ec", strokeColor: "#43845a" },
  question: { backgroundColor: "#e6f5f6", strokeColor: "#3d8589" },
  warning: { backgroundColor: "#ffede8", strokeColor: "#b55c45" }
};

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maxLength) : "";
}

function positionFor(layout: LessonLayout, index: number, count: number): LessonPosition {
  if (layout === "worked_example") {
    return { x: 180, y: 225 + index * 220, width: 660, height: 172 };
  }

  if (layout === "comparison") {
    const column = index % 2;
    const row = Math.floor(index / 2);
    return { x: 110 + column * 535, y: 235 + row * 255, width: 455, height: 215 };
  }

  if (layout === "concept_map") {
    if (index === 0) return { x: 560, y: 245, width: 420, height: 190 };
    const satellite = index - 1;
    const column = satellite % 3;
    const row = Math.floor(satellite / 3);
    return { x: 85 + column * 505, y: 545 + row * 230, width: 420, height: 185 };
  }

  if (count <= 5) {
    return { x: 100 + index * 315, y: 235, width: 255, height: 180 };
  }

  const row = Math.floor(index / 3);
  const offset = index % 3;
  const column = row % 2 === 0 ? offset : 2 - offset;
  return { x: 100 + column * 330, y: 235 + row * 230, width: 270, height: 180 };
}

export type LessonBuildResult =
  | { elements: Record<string, unknown>[]; layout: LessonLayout; sectionCount: number }
  | { error: string };

export function buildLessonSkeletons(args: Record<string, unknown>): LessonBuildResult {
  const title = cleanText(args.title, 100);
  if (!title) return { error: "A clear lesson title is required." };

  const allowedLayouts: LessonLayout[] = ["sequence", "worked_example", "comparison", "concept_map"];
  const layout = allowedLayouts.includes(args.layout as LessonLayout)
    ? args.layout as LessonLayout
    : null;
  if (!layout) return { error: "Choose sequence, worked_example, comparison or concept_map." };

  const rawSections = Array.isArray(args.sections) ? args.sections.slice(0, 8) : [];
  const allowedKinds: LessonSection["kind"][] = ["concept", "step", "example", "result", "question", "warning"];
  const sections: LessonSection[] = rawSections.flatMap((raw: unknown, index: number) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const section = raw as Record<string, unknown>;
    const heading = cleanText(section.heading, 64);
    if (!heading) return [];
    const kind = allowedKinds.includes(section.kind as LessonSection["kind"])
      ? section.kind as LessonSection["kind"]
      : layout === "worked_example" ? (index === 0 ? "concept" : "step") : "concept";
    return [{
      id: cleanText(section.id, 48) || `section-${index + 1}`,
      heading,
      detail: cleanText(section.detail, 220),
      kind
    }];
  });

  if (sections.length < 2) return { error: "A teaching visual needs at least two sections with headings." };

  const elements: Record<string, unknown>[] = [{
    type: "text",
    x: 110,
    y: 72,
    text: title,
    fontSize: 30,
    strokeColor: "#26344d"
  }];
  const subtitle = cleanText(args.subtitle, 180);
  if (subtitle) {
    elements.push({
      type: "text",
      x: 112,
      y: 125,
      text: subtitle,
      fontSize: 17,
      strokeColor: "#64748b"
    });
  }

  const idMap = new Map<string, string>();
  const nodeIds: string[] = [];
  let lowestY = 0;

  sections.forEach((section, index) => {
    const nodeId = "lesson-" + crypto.randomUUID();
    if (!idMap.has(section.id)) idMap.set(section.id, nodeId);
    nodeIds.push(nodeId);
    const position = positionFor(layout, index, sections.length);
    lowestY = Math.max(lowestY, position.y + position.height);
    const style = sectionStyles[section.kind];
    const label = section.detail ? section.heading + "\n\n" + section.detail : section.heading;
    elements.push({
      id: nodeId,
      type: "rectangle",
      ...position,
      strokeColor: style.strokeColor,
      backgroundColor: style.backgroundColor,
      label: { text: label, fontSize: section.detail ? 18 : 21 }
    });
  });

  const explicitConnections = Array.isArray(args.connections)
    ? args.connections.slice(0, 12)
    : [];
  const hasExplicitConnections = explicitConnections.length > 0;
  const connections: Array<{ from: string; to: string; label: string }> = [];

  if (hasExplicitConnections) {
    for (const raw of explicitConnections) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const connection = raw as Record<string, unknown>;
      const from = idMap.get(cleanText(connection.from, 48));
      const to = idMap.get(cleanText(connection.to, 48));
      if (!from || !to || from === to) continue;
      connections.push({ from, to, label: cleanText(connection.label, 48) });
    }
  } else if (layout === "sequence" || layout === "worked_example") {
    for (let index = 0; index < nodeIds.length - 1; index += 1) {
      connections.push({ from: nodeIds[index], to: nodeIds[index + 1], label: "" });
    }
  } else if (layout === "concept_map") {
    for (let index = 1; index < nodeIds.length; index += 1) {
      connections.push({ from: nodeIds[0], to: nodeIds[index], label: "" });
    }
  }

  for (const connection of connections) {
    elements.push({
      type: "arrow",
      x: 0,
      y: 0,
      width: 100,
      height: 0,
      strokeColor: "#718096",
      start: { id: connection.from },
      end: { id: connection.to },
      ...(connection.label ? { label: { text: connection.label } } : {})
    });
  }

  const takeaway = cleanText(args.takeaway, 240);
  if (takeaway) {
    elements.push({
      type: "rectangle",
      x: 110,
      y: lowestY + 75,
      width: 760,
      height: 105,
      strokeColor: "#43845a",
      backgroundColor: "#e7f6ec",
      label: { text: "Key takeaway\n" + takeaway, fontSize: 19 }
    });
  }

  return { elements, layout, sectionCount: sections.length };
}
