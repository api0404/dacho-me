import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { pageTypeSchema, pageWidthSchema, pageBlocksSchema } from "./public-page-blocks.js";
import { withAccountWrite } from "./account-deletion.js";
import { createPageDraft, editOwnedPage, lockPageAccount, ownedPage, ownedPublicPages, pageSnapshot, setPagePublication } from "./public-pages.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { pageOf, readHints, security, type RunTool } from "../integrations/tool-contract.js";
import type { Scope } from "../integrations/oauth.js";

const fields = z.strictObject({
  pageType: pageTypeSchema.optional(),
  layoutWidth: pageWidthSchema.optional(),
  blocks: pageBlocksSchema.optional(),
  name: z.string().trim().min(1).max(80),
  bio: z.string().max(500),
  instagram: z.string().max(30).optional(),
  github: z.string().max(30).optional(),
  website: z.string().max(2048).optional(),
  seoTitle: z.string().max(120).optional(),
  seoDescription: z.string().max(300).optional(),
  introduction: z.string().max(1500).optional(),
  featuredTitle: z.string().max(80).optional(),
  indexable: z.boolean().optional(),
  links: z.array(z.strictObject({ label: z.string().max(80), url: z.string().max(2048), pinned: z.boolean() })).max(15),
  featured: z.array(z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("link"), label: z.string().max(80), description: z.string().max(180), url: z.string().max(2048) }),
    z.strictObject({ kind: z.literal("collection"), label: z.string().max(80), description: z.string().max(180), collectionId: z.string().max(128) }),
  ])).max(6),
});
const pageId = z.string().min(1).max(128);
const revision = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const requestId = z.uuid();
const confirm = z.literal(true).describe("True only after the user explicitly approves the exact public change.");
const draftHints = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const publicHints = { ...draftHints, openWorldHint: true, destructiveHint: true };
const output = { page: z.record(z.string(), z.unknown()) };

export function registerPublicPageTools(server: McpServer, user: string, run: RunTool, has: (scope: Scope) => boolean) {
  function write<T extends Record<string, unknown>>(action: string, id: string, input: unknown, apply: () => Promise<T>) {
    return withAccountWrite(user, () => inTransaction(postgresPool(), async () => {
      await lockPageAccount(user);
      return postgresWriteReceipt(user, action, id, input, async () => ({ page: await apply() }));
    }));
  }
  if (has("pages:read")) {
    server.registerTool("list_public_pages", {
      description: "List your own published pages and private drafts. Use get_public_page for full content and a revision.",
      inputSchema: { limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).max(1000000).default(0) },
      annotations: readHints, _meta: security("pages:read"),
    }, input => run("pages:read", async () => pageOf((await ownedPublicPages(user)).map(page => {
      const { id, name, slug, published, url, revision, pageType, hasUnpublishedChanges } = pageSnapshot(page);
      return { id, name, slug, published, url, revision, pageType, hasUnpublishedChanges };
    }), input)));
    server.registerTool("get_public_page", {
      description: "Read a page you own, including its private draft content and current revision. Never publish without reviewing the content.",
      inputSchema: { pageId }, outputSchema: output, annotations: readHints, _meta: security("pages:read"),
    }, input => run("pages:read", async () => ({ page: await ownedPage(user, input.pageId) })));
  }
  if (has("pages:write")) {
    server.registerTool("create_public_page", {
      description: "Create an unpublished draft. No URL is assigned and nothing is publicly visible. Indexing defaults to false. Existing account page limits apply.",
      inputSchema: { requestId, page: fields }, outputSchema: output, annotations: draftHints, _meta: security("pages:write"),
    }, ({ requestId, page }) => run("pages:write", () => write("public-page-create", requestId, page, () => createPageDraft(user, page))));
    server.registerTool("update_public_page", {
      description: "Edit an owned page using its current revision. Omitted fields are preserved. Set saveAsDraft=true to save private working changes without altering the live page. Direct live edits require pages:publish and confirmLive=true after explicit user approval of the complete working content.",
      inputSchema: { requestId, pageId, expectedRevision: revision, changes: fields.partial(), saveAsDraft: z.boolean().default(false), confirmLive: z.boolean().default(false) },
      outputSchema: output, annotations: publicHints, _meta: security("pages:write"),
    }, ({ requestId, ...input }) => run("pages:write", () => write("public-page-update", requestId, input, () =>
      editOwnedPage(user, input.pageId, input.expectedRevision, input.changes, has("pages:publish") && input.confirmLive, input.saveAsDraft))));
  }
  if (has("pages:publish")) {
    server.registerTool("publish_public_page", {
      description: "Publish a reviewed draft at a specified dacho.me address, or publish working changes at its current address. Use an empty slug only for publishing homepage working changes. Confirm the exact content and address with the user first.",
      inputSchema: { requestId, pageId, expectedRevision: revision, slug: z.string().max(30), confirm },
      outputSchema: output, annotations: publicHints, _meta: security("pages:publish"),
    }, ({ requestId, ...input }) => run("pages:publish", () => write("public-page-publish", requestId, input, () =>
      setPagePublication(user, input.pageId, input.expectedRevision, input.slug))));
    server.registerTool("unpublish_public_page", {
      description: "Remove the public address of an owned page while preserving its content as a draft. The site homepage cannot be unpublished. Confirm with the user first.",
      inputSchema: { requestId, pageId, expectedRevision: revision, confirm },
      outputSchema: output, annotations: publicHints, _meta: security("pages:publish"),
    }, ({ requestId, ...input }) => run("pages:publish", () => write("public-page-unpublish", requestId, input, () =>
      setPagePublication(user, input.pageId, input.expectedRevision, null))));
  }
}
