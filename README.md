# AI Workforce

Recovered source snapshot from the existing Vercel production deployment.

## Recovery status

- Source files identified in Vercel deployment: 62
- Complete source files recovered into this repository: 49
- Files deliberately omitted: 13 files whose Vercel file-content response was truncated at 1,500 bytes. They were not committed as broken partial files.
- Vercel project root directory remains configured as `src`; recovered project files preserve that layout.

## Important

This is an incomplete recovery snapshot and is **not build-ready**. Do not deploy it or connect it to production until the 13 omitted files have been recovered in full and the project has passed build and runtime checks.

The existing Vercel production deployment and Neon database were not modified during this recovery.
