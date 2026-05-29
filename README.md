# animus-subject-gradle-plugin-versions

Gradle Plugin Portal version subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-gradle-plugin-versions --signature-policy strict
```

## Configuration

Required environment:

- `GRADLE_PLUGIN_ID`

Optional environment:

- `GRADLE_PLUGIN_PORTAL_M2_URL` defaults to `https://plugins.gradle.org/m2`.
- `GRADLE_PLUGIN_VERSION` filters a specific plugin version locally.
- `GRADLE_PLUGIN_QUERY` applies a local text query to list calls.
- `GRADLE_PLUGIN_LIMIT` caps list calls between 1 and 500 versions.

## Subject Kind

This plugin serves `gradle.plugin.version` subjects. Subject ids are shaped as:

```text
gradle.plugin.version:com.github.ben-manes.versions:0.54.0
```

The plugin lists and reads Gradle Plugin Portal versions through the portal's
Maven2 metadata. Marker coordinates, release metadata, marker POM dependency
coordinates, plugin portal URLs, and Maven metadata URLs are preserved in
`custom`.
