import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-gradle-plugin-versions";
const VERSION = "0.1.0";
const SUBJECT_KIND = "gradle.plugin.version";

interface Config {
  m2Url: string;
  pluginId: string;
  version?: string;
  query?: string;
  limit: number;
}

interface GradlePluginMetadata {
  groupId?: string;
  artifactId?: string;
  latest?: string;
  release?: string;
  versions: string[];
  lastUpdated?: string;
}

interface PomDependency {
  groupId?: string;
  artifactId?: string;
  version?: string;
}

interface GradlePluginVersion {
  pluginId: string;
  version: string;
  metadata: GradlePluginMetadata;
  dependency?: PomDependency;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  const pluginId = optionalEnv("GRADLE_PLUGIN_ID");
  if (!pluginId) throw new Error("GRADLE_PLUGIN_ID is required");
  return {
    m2Url: normalizeBaseUrl(optionalEnv("GRADLE_PLUGIN_PORTAL_M2_URL"), "https://plugins.gradle.org/m2"),
    pluginId,
    version: optionalEnv("GRADLE_PLUGIN_VERSION"),
    query: optionalEnv("GRADLE_PLUGIN_QUERY"),
    limit: readPositiveInt(optionalEnv("GRADLE_PLUGIN_LIMIT"), 100, 500),
  };
}

function markerGroupPath(pluginId: string): string {
  return pluginId.replace(/\./g, "/");
}

function markerArtifactId(pluginId: string): string {
  return `${pluginId}.gradle.plugin`;
}

function metadataPath(pluginId: string): string {
  return `/${markerGroupPath(pluginId)}/${markerArtifactId(pluginId)}/maven-metadata.xml`;
}

function pomPath(pluginId: string, version: string): string {
  const artifactId = markerArtifactId(pluginId);
  return `/${markerGroupPath(pluginId)}/${artifactId}/${encodeURIComponent(version)}/${artifactId}-${encodeURIComponent(version)}.pom`;
}

function versionSubjectId(pluginId: string, version: string): string {
  return `${SUBJECT_KIND}:${pluginId}:${version}`;
}

function parseVersionId(id: string, fallbackPluginId: string): { pluginId: string; version: string } {
  if (!id.startsWith(`${SUBJECT_KIND}:`)) {
    if (id.trim()) return { pluginId: fallbackPluginId, version: id.trim() };
    throw new Error(`expected id '${SUBJECT_KIND}:<plugin-id>:<version>', got '${id}'`);
  }
  const rest = id.slice(`${SUBJECT_KIND}:`.length);
  const split = rest.lastIndexOf(":");
  if (split < 1 || split === rest.length - 1) throw new Error(`expected id '${SUBJECT_KIND}:<plugin-id>:<version>', got '${id}'`);
  return { pluginId: rest.slice(0, split), version: rest.slice(split + 1) };
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function firstTag(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  const value = match?.[1];
  return value ? decodeXml(value.trim()) : undefined;
}

function allTags(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((match) => decodeXml((match[1] ?? "").trim()));
}

function parseMavenTimestamp(value: string | undefined): string | undefined {
  if (!value || !/^\d{14}$/.test(value)) return undefined;
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}.000Z`;
  const millis = Date.parse(iso);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function parseMetadata(xml: string): GradlePluginMetadata {
  const versionsBlock = xml.match(/<versions>([\s\S]*?)<\/versions>/)?.[1] ?? "";
  return {
    groupId: firstTag(xml, "groupId"),
    artifactId: firstTag(xml, "artifactId"),
    latest: firstTag(xml, "latest"),
    release: firstTag(xml, "release"),
    versions: allTags(versionsBlock, "version"),
    lastUpdated: firstTag(xml, "lastUpdated"),
  };
}

function parseFirstPomDependency(xml: string): PomDependency | undefined {
  const dependenciesBlock = xml.match(/<dependencies>([\s\S]*?)<\/dependencies>/)?.[1];
  if (!dependenciesBlock) return undefined;
  const dependencyBlock = dependenciesBlock.match(/<dependency>([\s\S]*?)<\/dependency>/)?.[1];
  if (!dependencyBlock) return undefined;
  return {
    groupId: firstTag(dependencyBlock, "groupId"),
    artifactId: firstTag(dependencyBlock, "artifactId"),
    version: firstTag(dependencyBlock, "version"),
  };
}

function isPrerelease(version: string): boolean {
  return /(?:^|[.-])(alpha|beta|milestone|preview|rc|cr|m)\d*$/i.test(version) || /-[0-9A-Za-z.-]+$/.test(version);
}

function nativeStatus(item: GradlePluginVersion): string {
  if (isPrerelease(item.version)) return "prerelease";
  if (item.version === item.metadata.release || item.version === item.metadata.latest) return "latest";
  return "released";
}

function statusFromVersion(item: GradlePluginVersion): SubjectStatus {
  return nativeStatus(item) === "prerelease" ? "in-progress" : "done";
}

function priorityFromVersion(item: GradlePluginVersion): number | undefined {
  const status = nativeStatus(item);
  if (status === "prerelease") return 2;
  if (status === "latest") return 5;
  if (status === "released") return 4;
  return undefined;
}

function labelsFromVersion(item: GradlePluginVersion): string[] {
  const labels = new Set<string>([item.pluginId, item.version, nativeStatus(item), markerArtifactId(item.pluginId)]);
  if (item.dependency?.groupId) labels.add(item.dependency.groupId);
  if (item.dependency?.artifactId) labels.add(item.dependency.artifactId);
  return [...labels];
}

function pluginPortalUrl(item: GradlePluginVersion): string {
  return `https://plugins.gradle.org/plugin/${encodeURIComponent(item.pluginId)}/${encodeURIComponent(item.version)}`;
}

function markerCoordinate(pluginId: string, version: string): string {
  return `${pluginId}:${markerArtifactId(pluginId)}:${version}`;
}

function subjectFromVersion(config: Config, item: GradlePluginVersion, fetchedAt = new Date().toISOString()): Subject {
  const timestamp = parseMavenTimestamp(item.metadata.lastUpdated) ?? fetchedAt;
  return {
    id: versionSubjectId(item.pluginId, item.version),
    kind: SUBJECT_KIND,
    title: `Gradle plugin ${item.pluginId} ${item.version}`,
    description: `Gradle Plugin Portal marker version ${markerCoordinate(item.pluginId, item.version)}`,
    status: statusFromVersion(item),
    created_at: timestamp,
    updated_at: timestamp,
    labels: labelsFromVersion(item),
    assignee: undefined,
    url: pluginPortalUrl(item),
    native_status: nativeStatus(item),
    priority: priorityFromVersion(item),
    custom: {
      plugin_id: item.pluginId,
      version: item.version,
      marker_group_id: item.metadata.groupId ?? item.pluginId,
      marker_artifact_id: item.metadata.artifactId ?? markerArtifactId(item.pluginId),
      marker_coordinate: markerCoordinate(item.pluginId, item.version),
      latest: item.metadata.latest,
      release: item.metadata.release,
      last_updated: item.metadata.lastUpdated,
      last_updated_at: parseMavenTimestamp(item.metadata.lastUpdated),
      implementation_group_id: item.dependency?.groupId,
      implementation_artifact_id: item.dependency?.artifactId,
      implementation_version: item.dependency?.version,
      plugin_portal_url: pluginPortalUrl(item),
      metadata_url: `${config.m2Url}${metadataPath(item.pluginId)}`,
      marker_pom_url: `${config.m2Url}${pomPath(item.pluginId, item.version)}`,
    },
  };
}

function matchesFilters(config: Config, item: GradlePluginVersion, params: SubjectListParams): boolean {
  const subject = subjectFromVersion(config, item);
  if (config.version && item.version !== config.version) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function versionsFromMetadata(pluginId: string, metadata: GradlePluginMetadata, dependencies: Record<string, PomDependency | undefined>, limit = 100): GradlePluginVersion[] {
  const versions = [...metadata.versions].reverse().slice(0, limit);
  return versions.map((version) => ({
    pluginId,
    version,
    metadata,
    dependency: dependencies[version],
  }));
}

class GradlePluginVersionsClient {
  constructor(private readonly config: Config) {}

  async requestText(path: string): Promise<string> {
    const headers = new Headers();
    headers.set("Accept", "application/xml,text/xml,text/plain");
    headers.set("User-Agent", `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`);
    const response = await fetch(`${this.config.m2Url}${path}`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Gradle Plugin Portal ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return text;
  }

  async metadata(pluginId = this.config.pluginId): Promise<GradlePluginMetadata> {
    return parseMetadata(await this.requestText(metadataPath(pluginId)));
  }

  async dependency(pluginId: string, version: string): Promise<PomDependency | undefined> {
    try {
      return parseFirstPomDependency(await this.requestText(pomPath(pluginId, version)));
    } catch {
      return undefined;
    }
  }

  async list(): Promise<GradlePluginVersion[]> {
    const metadata = await this.metadata();
    const selected = metadata.versions
      .filter((version) => !this.config.version || version === this.config.version)
      .reverse()
      .slice(0, this.config.limit);
    const dependencyEntries = await Promise.all(selected.map(async (version) => [version, await this.dependency(this.config.pluginId, version)] as const));
    return versionsFromMetadata(this.config.pluginId, metadata, Object.fromEntries(dependencyEntries), this.config.limit).filter((item) => !this.config.version || item.version === this.config.version);
  }

  async get(pluginId: string, version: string): Promise<GradlePluginVersion> {
    const metadata = await this.metadata(pluginId);
    if (!metadata.versions.includes(version)) throw new Error(`Gradle plugin ${pluginId} version ${version} was not found`);
    const dependency = await this.dependency(pluginId, version);
    return { pluginId, version, metadata, dependency };
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: GradlePluginVersionsClient; config: Config } | null = null;
  const runtime = (): { client: GradlePluginVersionsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new GradlePluginVersionsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const versions = await client.list();
      return {
        subjects: versions.filter((version) => matchesFilters(config, version, params)).map((version) => subjectFromVersion(config, version)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const parsed = parseVersionId(params.id, config.pluginId);
      return subjectFromVersion(config, await client.get(parsed.pluginId, parsed.version));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["released", "latest", "prerelease"],
        status_dispatch_hints: [
          { native_status: "released", status: "done" },
          { native_status: "latest", status: "done" },
          { native_status: "prerelease", status: "in-progress" },
        ],
        custom_fields: ["plugin_id", "version", "marker_group_id", "marker_artifact_id", "marker_coordinate", "latest", "release", "last_updated", "last_updated_at", "implementation_group_id", "implementation_artifact_id", "implementation_version", "plugin_portal_url", "metadata_url", "marker_pom_url"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { GradlePluginVersionsClient, labelsFromVersion, markerArtifactId, markerCoordinate, markerGroupPath, matchesFilters, metadataPath, nativeStatus, parseFirstPomDependency, parseMavenTimestamp, parseMetadata, parseVersionId, pluginPortalUrl, pomPath, priorityFromVersion, statusFromVersion, subjectFromVersion, versionSubjectId, versionsFromMetadata };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Gradle Plugin Portal versions subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "GRADLE_PLUGIN_ID", description: "Gradle plugin id, for example com.github.ben-manes.versions.", required: true },
    { name: "GRADLE_PLUGIN_PORTAL_M2_URL", description: "Optional Gradle Plugin Portal Maven2 base URL. Defaults to https://plugins.gradle.org/m2.", required: false },
    { name: "GRADLE_PLUGIN_VERSION", description: "Optional local plugin version filter.", required: false },
    { name: "GRADLE_PLUGIN_QUERY", description: "Optional local text query applied to list calls.", required: false },
    { name: "GRADLE_PLUGIN_LIMIT", description: "Optional list page size from 1 to 500. Defaults to 100.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
