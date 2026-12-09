import type { IncomingMessage, ServerResponse } from "node:http";
import { handleRequest } from "../server/index";

export default function handler(request: IncomingMessage, response: ServerResponse): void {
  handleRequest(request, response);
}
