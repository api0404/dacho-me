# dacho.me — Notion LLM guide

PostgreSQL is authoritative. This Git guide describes the command-only source candidate; existing workspace guides must still be refreshed. Use the private Command Inbox for all reads and writes. Do not query old synchronized or LEGACY databases. Fetch the actual inbox database and obtain its data source ID; do not guess IDs.

Submit Name, Arguments (JSON), Submitted=true, and fetch the exact page until Result is present. Use the envelope `{action,requestId,input}`. Call `describe_tools` with `input:{ }` for discovery, or `input:{names:["get_nutrition"]}` for exact schemas. Use new UUIDs for new calls, identical IDs and arguments for uncertain retries. Check the outer status and each individual write result. Normalize one Notion Markdown escaping layer if necessary. Use explicit dates, current revisions and user-authorized mutations. Never invent values or treat missing data as zero.

Sensitive tools are available only with the corresponding module and explicit source-bound consent. No Notion SQL queries or periodic tracker copies are needed. Command results may contain private information; keep the inbox private.

See [command reference](notion-command-reference.md) for examples and [retirement instructions](notion-projection-retirement.md) for old databases. Existing custom instruction pages must be reviewed manually; the provisioner preserves them.

Public Pages: create unpublished drafts first. Use the current page revision for edits and publication. Confirm the exact content and destination with the user before publishing, unpublishing or changing a live page. Discovery reports whether the independent source-bound grants are enabled.
