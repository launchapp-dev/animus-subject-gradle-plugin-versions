import { describe, expect, it } from "vitest";
import {
  labelsFromVersion,
  markerArtifactId,
  markerCoordinate,
  markerGroupPath,
  matchesFilters,
  metadataPath,
  nativeStatus,
  parseFirstPomDependency,
  parseMavenTimestamp,
  parseMetadata,
  parseVersionId,
  pluginPortalUrl,
  pomPath,
  statusFromVersion,
  subjectFromVersion,
  versionSubjectId,
  versionsFromMetadata,
} from "./index";

const config = {
  m2Url: "https://plugins.gradle.org/m2",
  pluginId: "com.github.ben-manes.versions",
  limit: 100,
};

const metadataXml = `<?xml version='1.0' encoding='US-ASCII'?>
<metadata>
  <groupId>com.github.ben-manes.versions</groupId>
  <artifactId>com.github.ben-manes.versions.gradle.plugin</artifactId>
  <version>0.54.0</version>
  <versioning>
    <latest>0.54.0</latest>
    <release>0.54.0</release>
    <versions>
      <version>0.5-beta-6</version>
      <version>0.52.0</version>
      <version>0.53.0</version>
      <version>0.54.0</version>
    </versions>
    <lastUpdated>20260419192604</lastUpdated>
  </versioning>
</metadata>`;

const pomXml = `<project>
  <dependencies>
    <dependency>
      <groupId>com.github.ben-manes</groupId>
      <artifactId>gradle-versions-plugin</artifactId>
      <version>0.54.0</version>
    </dependency>
  </dependencies>
</project>`;

const metadata = parseMetadata(metadataXml);
const dependencies = {
  "0.54.0": parseFirstPomDependency(pomXml),
  "0.5-beta-6": {
    groupId: "com.github.ben-manes",
    artifactId: "gradle-versions-plugin",
    version: "0.5-beta-6",
  },
};

describe("Gradle Plugin Portal helpers", () => {
  it("builds marker coordinates and paths", () => {
    expect(markerGroupPath("com.github.ben-manes.versions")).toBe("com/github/ben-manes/versions");
    expect(markerArtifactId("com.github.ben-manes.versions")).toBe("com.github.ben-manes.versions.gradle.plugin");
    expect(metadataPath("com.github.ben-manes.versions")).toBe("/com/github/ben-manes/versions/com.github.ben-manes.versions.gradle.plugin/maven-metadata.xml");
    expect(pomPath("com.github.ben-manes.versions", "0.54.0")).toBe("/com/github/ben-manes/versions/com.github.ben-manes.versions.gradle.plugin/0.54.0/com.github.ben-manes.versions.gradle.plugin-0.54.0.pom");
    expect(markerCoordinate("com.github.ben-manes.versions", "0.54.0")).toBe("com.github.ben-manes.versions:com.github.ben-manes.versions.gradle.plugin:0.54.0");
  });

  it("parses metadata and marker POM dependencies", () => {
    expect(metadata.groupId).toBe("com.github.ben-manes.versions");
    expect(metadata.artifactId).toBe("com.github.ben-manes.versions.gradle.plugin");
    expect(metadata.release).toBe("0.54.0");
    expect(metadata.versions).toEqual(["0.5-beta-6", "0.52.0", "0.53.0", "0.54.0"]);
    expect(parseFirstPomDependency(pomXml)).toEqual({
      groupId: "com.github.ben-manes",
      artifactId: "gradle-versions-plugin",
      version: "0.54.0",
    });
  });

  it("maps versions to subjects", () => {
    const versions = versionsFromMetadata(config.pluginId, metadata, dependencies);
    const latest = versions.find((item) => item.version === "0.54.0")!;
    const subject = subjectFromVersion(config, latest);

    expect(nativeStatus(latest)).toBe("latest");
    expect(statusFromVersion(latest)).toBe("done");
    expect(subject.id).toBe("gradle.plugin.version:com.github.ben-manes.versions:0.54.0");
    expect(subject.kind).toBe("gradle.plugin.version");
    expect(subject.created_at).toBe("2026-04-19T19:26:04.000Z");
    expect(subject.custom?.implementation_artifact_id).toBe("gradle-versions-plugin");
  });

  it("maps prerelease status", () => {
    const prerelease = versionsFromMetadata(config.pluginId, metadata, dependencies, 10).find((item) => item.version === "0.5-beta-6")!;
    expect(nativeStatus(prerelease)).toBe("prerelease");
    expect(statusFromVersion(prerelease)).toBe("in-progress");
  });

  it("labels and filters versions", () => {
    const versions = versionsFromMetadata(config.pluginId, metadata, dependencies);
    const latest = versions.find((item) => item.version === "0.54.0")!;
    expect(labelsFromVersion(latest)).toEqual(["com.github.ben-manes.versions", "0.54.0", "latest", "com.github.ben-manes.versions.gradle.plugin", "com.github.ben-manes", "gradle-versions-plugin"]);
    expect(versions.filter((version) => matchesFilters({ ...config, version: "0.53.0" }, version, {}))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters({ ...config, query: "versions-plugin" }, version, {}))).toHaveLength(2);
    expect(versions.filter((version) => matchesFilters(config, version, { status: ["in-progress"] }))).toHaveLength(1);
  });

  it("formats urls, ids, and timestamps", () => {
    const latest = versionsFromMetadata(config.pluginId, metadata, dependencies).find((item) => item.version === "0.54.0")!;
    expect(pluginPortalUrl(latest)).toBe("https://plugins.gradle.org/plugin/com.github.ben-manes.versions/0.54.0");
    expect(versionSubjectId(config.pluginId, "0.54.0")).toBe("gradle.plugin.version:com.github.ben-manes.versions:0.54.0");
    expect(parseVersionId("gradle.plugin.version:com.github.ben-manes.versions:0.54.0", "fallback")).toEqual({ pluginId: "com.github.ben-manes.versions", version: "0.54.0" });
    expect(parseVersionId("0.54.0", config.pluginId)).toEqual({ pluginId: "com.github.ben-manes.versions", version: "0.54.0" });
    expect(parseMavenTimestamp("20260419192604")).toBe("2026-04-19T19:26:04.000Z");
  });
});
