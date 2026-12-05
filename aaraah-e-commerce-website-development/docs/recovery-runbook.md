# AARAAH recovery and retention runbook

Status: planning document, not a completed recovery drill. Never restore onto production to test recovery.

## Current recovery coverage

- GitHub: application source and numbered database migrations. Historical schema snapshot is reference material; never execute it wholesale against production.
- Weekly backup: emailed logical JSON and CSV export. Migration 0060 and its matching Edge deployment provide a consistent single-statement logical snapshot of the allowlisted shop tables and limited Auth metadata. If unavailable, the fallback export is explicitly incomplete. Neither is a full physical database or platform backup. The archive does not include password hashes, MFA secrets, storage file contents or all platform configuration. A successful email does not establish restorability.
- Photo ZIP: currently referenced originals, thumbnails and configured storefront artwork. Inspect backup-status.json and photos-list.csv. An incomplete ZIP is not sufficient for recovery. Historical order-only images and unmatched storage objects require a separate backup.
- Payment gateway: independent system of record. Never replay a real charge or refund as part of a restore.

## Before an incident

Account owner should retain a protected backup copy outside the primary Supabase project and mailbox, restricted to authorized staff. Keep credentials in the owner's password manager, not Git, backups or chat. Record the deployment commit, migration versions and configuration names (not values). Record backup date, archive integrity, completeness status and storage coverage. Review the latest weekly email after its scheduled run; do not upload customer archives to support chats.

The read-only SQL inventory in supabase/audit/storage-inventory.sql compares five known image buckets with known database image references, including order snapshots. Results are counts and known byte totals. Unmatched objects can be drafts, older shared links, URL-encoded paths or references outside these columns. Do not automatically delete them. No cleanup is authorized by this report.

## Isolated recovery drill

1. Owner provisions a separate, disposable non-production project and confirms cost/quota. Do not connect it to the production Razorpay account, live Resend sending or push notifications.
2. Reconstruct database structure and current migrations in a dependency-aware order. Review historical migrations before application; some contain data changes and are not safe to replay blindly. Verify all policies, grants, functions and triggers using synthetic accounts and data.
3. Choose an owner-approved private restore mechanism. For actual customer data, preserve existing user mapping or plan a password reset/re-enrollment and identity remapping with the owner; an email-only Auth export cannot recover credentials or MFA. Use synthetic data for the initial drill. Never insert live passwords or tokens in test fixtures.
4. Recreate image buckets and verify object mappings with the manifest. Keep original storage paths where appropriate; references to the old project must be reconciled. Include historical order-only objects before retiring any old storage.
5. Restore catalogue, settings and other data in foreign-key dependency order, with stock and payment automation reviewed to avoid duplicate adjustments. Verify record counts, representative references, constraints, media availability and totals. Do not use customer data in logs.
6. Run CI and synthetic checkout, cancellation, stock, coupon and refund-state checks. Use a simulated gateway only. Do not send live customer mail.
7. Document measured recovery duration, latest recoverable data timestamp, failures, rollback decision and owner sign-off. Until a drill is completed, RTO and RPO are unverified.

## Production incident

Owner should preserve evidence and backups, stop affected write paths if necessary, and reconcile payment and order state with authorized gateway records before restoring or switching traffic. Do not replay payment callbacks blindly or delete order history. Use a separate reviewed production recovery plan with rollback and validation gates.

## Open decisions

- Full database/platform backup method, frequency and retention beyond the bounded logical snapshot.
- Protected offsite copy of all required storage assets and configuration inventory.
- Whether the destructive Reset all orders feature should be disabled in production, or redesigned with independently verified step-up authorization and a recovery prerequisite.
- Server-side analytics delivery and consent policy (no secrets in repository).
