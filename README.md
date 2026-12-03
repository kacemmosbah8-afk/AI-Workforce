# AI Workforce

Source recovery and reconstruction workspace for the existing AI Workforce Vercel project.

## Source status

- Source files identified in the Vercel deployment: 62
- Complete files recovered directly from Vercel: 48
- Missing files reconstructed from the recovered application code and the live Neon schema: 14
- All 62 identified source paths are now represented in this repository.
- The 14 reconstructed files are new implementations, not byte-for-byte copies of the truncated originals.
- Vercel project root directory remains configured as `src`; repository layout preserves that configuration.

## Verification status

- Repository content checked after writes.
- A non-deploying GitHub Actions build workflow was added for Node.js 24 and Next.js.
- GitHub Actions run #1148 passed dependency installation, safe contract tests, PostgreSQL migration/security tests and the Next.js production build for integration commit `a05698d72eaaa7bbd9ea1c76c177e6e726acf6f5`.
- CI success does not prove provider credentials, live integrations, browser E2E, production migration or tenant-isolation acceptance. Production release remains blocked until those gates pass.

## Production safety

- Existing Vercel production deployment has not been changed.
- Neon production database has not been changed.
- No new production deployment has been created.
