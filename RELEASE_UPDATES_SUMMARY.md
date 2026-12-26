# Release Data Website Update Summary

## Problem
The website's release data in `data/releases.ts` was outdated, only containing releases up to v0.2.0, while the actual npm package and GitHub releases had been updated to v0.3.0 and v0.4.0.

## Changes Made
Updated `data/releases.ts` to add two missing releases:

### v0.4.0 - "AB Test & Campaign Management" (2026-12-05)
- Adds the AB Test resource with list, create, get, and update operations
- Adds campaign management and analytics operations
- Extends OAuth2 credential scopes with `ab_test:write` and `campaign:read`

### v0.3.0 - "Media Library & Ad Account" (2026-11-29)
- Adds the Media Library resource with 5 operations for managing media assets
- Omits null fields from media library asset updates
- Adds the Ad Account resource and fixes listLinkedBusinesses request builder
- Extends OAuth2 credential scopes with `media_library:read` and `ads:read`

## Verification
- ✅ All 26 tests pass (including 14 release-schema tests)
- ✅ TypeScript type-check passes (1 pre-existing CSS error, unrelated)
- ✅ Next.js build passes with 0 errors and 0 warnings
- ✅ ESLint passes with no warnings or errors
- ✅ Releases schema validation passes

## Release Order (newest first)
1. v0.4.0 - AB Test & Campaign Management (2026-12-05)
2. v0.3.0 - Media Library & Ad Account (2026-11-29)
3. v0.2.0 - User Account & Entity History (2026-11-16)
4. v0.1.2 - Media Uploads & Product Tags (2026-10-26)
5. v0.1.1 - Board Section Management (2026-10-18)
6. v0.1.0 - Initial Release (2026-10-15)

## Future Releases
The pattern is now set up so that adding a new release only requires:
1. Adding a new object to the `releases` array in `data/releases.ts` (following the existing format)
2. Running `validateReleases(releases)` at the bottom of the file (already present)
3. Creating a PR with the updated data file