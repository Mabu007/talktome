import type { ResourceKind, ResourceStatus } from "./types";

export interface ResourceCapability {
  id: string;
  kind: ResourceKind;
  provider: string;
  name: string;
  status: ResourceStatus;
  capabilities: string[];
  message?: string;
}

export interface ProviderConfiguration {
  openRouter: boolean;
  e2b: boolean;
  browserbase: boolean;
  github: boolean;
}

export interface ResourceAdapterDefinition {
  id: string;
  kind: ResourceKind;
  provider: string;
  name: string;
  capabilities: string[];
  configured: (configuration: ProviderConfiguration) => boolean;
  supported: boolean;
  missingConfigurationMessage?: string;
}

export class ResourceRegistry {
  private readonly definitions = new Map<string, ResourceAdapterDefinition>();

  register(definition: ResourceAdapterDefinition): void {
    if (!definition.id.trim()) throw new Error("A resource adapter needs an id.");
    if (this.definitions.has(definition.id)) throw new Error("Resource adapter already registered: " + definition.id);
    this.definitions.set(definition.id, definition);
  }

  list(configuration: ProviderConfiguration): ResourceCapability[] {
    return [...this.definitions.values()].map((definition) => {
      const configured = definition.configured(configuration);
      const status: ResourceStatus = !definition.supported
        ? "unavailable"
        : configured ? "available" : "not_configured";
      return {
        id: definition.id,
        kind: definition.kind,
        provider: definition.provider,
        name: definition.name,
        status,
        capabilities: [...definition.capabilities],
        ...(!definition.supported
          ? { message: "This integration has not been implemented." }
          : !configured && definition.missingConfigurationMessage
            ? { message: definition.missingConfigurationMessage }
            : {})
      };
    });
  }

  resolve(requirements: string[], configuration: ProviderConfiguration): {
    available: ResourceCapability[];
    missing: Array<{ requirement: string; reason: string }>;
  } {
    const resources = this.list(configuration);
    const available: ResourceCapability[] = [];
    const missing: Array<{ requirement: string; reason: string }> = [];

    for (const requirement of [...new Set(requirements)]) {
      const resource = resources.find((item) => item.id === requirement ||
        item.capabilities.includes(requirement));
      if (resource?.status === "available") {
        if (!available.some((item) => item.id === resource.id)) available.push(resource);
      } else {
        missing.push({
          requirement,
          reason: resource?.message || (
            resource ? resource.name + " is not configured." : "No resource adapter provides this capability."
          )
        });
      }
    }

    return { available, missing };
  }
}

export function createDefaultResourceRegistry(): ResourceRegistry {
  const registry = new ResourceRegistry();
  registry.register({
    id: "terminal.e2b", kind: "terminal", provider: "e2b",
    name: "Isolated Linux terminal",
    capabilities: ["terminal", "shell", "linux", "repository-inspection", "script-execution"],
    configured: (config) => config.e2b, supported: true,
    missingConfigurationMessage: "Add E2B_API_KEY on the server."
  });
  registry.register({
    id: "browser.browserbase", kind: "browser", provider: "browserbase",
    name: "Remote Chromium browser",
    capabilities: ["browser", "web-navigation", "web-inspection", "screenshot"],
    configured: (config) => config.browserbase, supported: true,
    missingConfigurationMessage: "Add BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID on the server."
  });
  registry.register({
    id: "application.github", kind: "application", provider: "github",
    name: "GitHub read-only integration",
    capabilities: ["github", "repository-read", "issue-read", "workflow-read"],
    configured: (config) => config.github, supported: true,
    missingConfigurationMessage: "Add GITHUB_TOKEN on the server."
  });
  registry.register({
    id: "model.openrouter", kind: "model", provider: "openrouter",
    name: "Configured reasoning model",
    capabilities: ["model", "reasoning", "research", "writing", "code-generation"],
    configured: (config) => config.openRouter, supported: true,
    missingConfigurationMessage: "Add OPENROUTER_API_KEY on the server."
  });

  for (const app of ["gmail", "whatsapp", "youtube", "drive", "canva"]) {
    registry.register({
      id: "application." + app, kind: "application", provider: app,
      name: app[0].toUpperCase() + app.slice(1),
      capabilities: [app],
      configured: () => false,
      supported: false
    });
  }
  return registry;
}
