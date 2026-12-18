---
name: Archiver v8 API
description: The installed Archiver major version uses ESM archive classes for archive creation.
---

Archiver 8's ESM entrypoint exports `ZipArchive` rather than the older callable `archiver(format, options)` factory. Create ZIP archives with `new ZipArchive(...)` and handle its warning and error events.

**Why:** Older Archiver examples target a different package API and can fail TypeScript checks or runtime startup.

**How to apply:** When creating streamed archives or changing the Archiver dependency, check the installed package's entrypoint and type definitions before reusing examples from older versions.
