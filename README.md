# AI Workforce

Source recovery and reconstruction workspace for the existing AI Workforce Vercel project.

## Source status

- Source files identified in the Vercel deployment: 62
- Complete files recovered directly from Vercel: 49
- Missing files reconstructed from the recovered application code and the live Neon schema: 13
- All 62 identified source paths are now represented in this repository.
- The 13 reconstructed files are new implementations, not byte-for-byte copies of the truncated originals.
- Vercel project root directory remains configured as `src`; repository layout preserves that configuration.

## Verification status

- Repository content checked after writes.
- A non-deploying GitHub Actions build workflow was added for Node.js 24 and Next.js.
- A successful CI build has not yet been confirmed.
- This repository is not approved for production deployment until CI/build and runtime checks pass.

## Production safety

- Existing Vercel production deployment has not been changed.
- Neon production database has not been changed.
- No new production deployment has been created.
