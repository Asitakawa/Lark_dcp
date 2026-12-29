# Lark DCP

A sanitized source mirror of a Feishu/Miaoda data inspection tool. The project provides a read-only inspection workflow with versioned rules, manual rule definitions, selectable source tables, scoped row checks, review records, and bot delivery adapters.

## Public mirror boundary

This repository intentionally excludes platform sessions, deployment metadata, capability exports, local agent instructions, development memories, build output, and real tenant/user identifiers. Feishu and Miaoda identifiers in the source are placeholders. Configure your own tenant, app, source table, dictionary, and identity values before deployment.

## Development

```bash
npm install
cp .env.example .env.local
npm run type:check
node --test scripts/test-*.cjs
```

The platform packages under `@lark-apaas/*` may require the corresponding platform registry or generated runtime when you deploy inside Miaoda.

## Safety

The inspection workflow is designed to read source tables and write results to the application database. Review the rule definitions and delivery policy before enabling any external notifications. Never commit `.env.local`, access tokens, exported tenant data, or platform session files.

## Synchronization

The maintainer keeps this repository synchronized from the internal development branch after each substantive change. Synchronization applies a fresh sensitive-data scrub before pushing. The public `main` branch is a source mirror and is separate from any Miaoda release or production deployment.

## Rule configuration

Set both `IP_DICT_BASE_TOKEN` and `IP_DICT_TABLE_ID` in the server environment before syncing a dictionary. Keep actual identifiers out of Git.

In V2, IP-02 and IP-07 check individual names. IP-04 checks the separator independently. IP-06 uses the brand fallback only when no other IP is recognized. Super administrators can edit classification keywords on CL-04 through CL-07 and optional comparison exclusions on CD-05. The exclusions apply to both names, without changing source fields or other rules. The saved settings and notification policy are versioned together.
