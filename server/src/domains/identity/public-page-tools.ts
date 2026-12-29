import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  pageTypeSchema,
  pageWidthSchema,
  pageBlocksSchema,
  pageBlockSchema,
} from "./public-page-blocks.js";
import { withAccountWrite } from "./account-deletion.js";
import { readPageImageFile } from "../library/page-images.js";
import {
  addPageAsset,
  checkedPage,
  createPageDraft,
  editOwnedPage,
  lockPageAccount,
  ownedPage,
  ownedPublicPages,
  pageSnapshot,
  setPagePublication,
} from "./public-pages.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  pageOf,
  readHints,
  security,
  type RunTool,
  withInboxPolicy,
} from "../integrations/tool-contract.js";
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
  links: z
    .array(
      z.strictObject({
        label: z.string().max(80),
        url: z.string().max(2048),
        pinned: z.boolean(),
      }),
    )
    .max(15),
  featured: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("link"),
          label: z.string().max(80),
          description: z.string().max(180),
          url: z.string().max(2048),
        }),
        z.strictObject({
          kind: z.literal("collection"),
          label: z.string().max(80),
          description: z.string().max(180),
          collectionId: z.string().max(128),
        }),
      ]),
    )
    .max(6),
});
const pageId = z.string().min(1).max(128);
const revision = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const requestId = z.uuid();
const confirm = z
  .literal(true)
  .describe(
    "True only after the user explicitly approves the exact public change.",
  );
const draftHints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const publicHints = {
  ...draftHints,
  openWorldHint: true,
  destructiveHint: true,
};
const output = { page: z.record(z.string(), z.unknown()) };

export function registerPublicPageTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  function record<T extends Record<string, unknown>>(
    action: string,
    id: string,
    input: unknown,
    apply: () => Promise<T>,
  ) {
    return withAccountWrite(user, () =>
      inTransaction(postgresPool(), async () => {
        await lockPageAccount(user);
        return postgresWriteReceipt(user, action, id, input, apply);
      }),
    );
  }
  const write = (
    action: string,
    id: string,
    input: unknown,
    apply: () => Promise<Record<string, unknown>>,
  ) => record(action, id, input, async () => ({ page: await apply() }));
  if (has("pages:read")) {
    server.registerTool(
      "list_public_pages",
      {
        description:
          "List your own published pages and private drafts. Use get_public_page for full content and a revision.",
        inputSchema: {
          limit: z.number().int().min(1).max(50).default(20),
          offset: z.number().int().min(0).max(1000000).default(0),
        },
        annotations: readHints,
        _meta: security("pages:read"),
      },
      (input) =>
        run("pages:read", async () =>
          pageOf(
            (await ownedPublicPages(user)).map((page) => {
              const {
                id,
                name,
                slug,
                published,
                url,
                revision,
                pageType,
                hasUnpublishedChanges,
              } = pageSnapshot(page);
              return {
                id,
                name,
                slug,
                published,
                url,
                revision,
                pageType,
                hasUnpublishedChanges,
              };
            }),
            input,
          ),
        ),
    );
    server.registerTool(
      "list_page_assets",
      {
        description:
          "List image assets uploaded to a page you own. Use asset IDs in image and gallery blocks. No image bytes or public sharing URLs are returned.",
        inputSchema: { pageId },
        annotations: readHints,
        _meta: security("pages:read"),
      },
      ({ pageId }) =>
        run("pages:read", async () => {
          await ownedPage(user, pageId);
          const { rows } = await postgresConnection().query(
            'SELECT id,mime,octet_length(bytes) AS size,created_at AS "createdAt" FROM identity.public_page_assets WHERE page_id=$1 ORDER BY created_at',
            [pageId],
          );
          return { items: rows };
        }),
    );
    server.registerTool(
      "get_public_page",
      {
        description:
          "Read a page you own, including its private draft content and current revision. Never publish without reviewing the content.",
        inputSchema: { pageId },
        outputSchema: output,
        annotations: readHints,
        _meta: security("pages:read"),
      },
      (input) =>
        run("pages:read", async () => ({
          page: await ownedPage(user, input.pageId),
        })),
    );
  }
  if (has("pages:write")) {
    server.registerTool(
      "create_public_page",
      {
        description:
          "Create an unpublished draft. No URL is assigned and nothing is publicly visible. Indexing defaults to false. Existing account page limits apply.",
        inputSchema: { requestId, page: fields },
        outputSchema: output,
        annotations: draftHints,
        _meta: withInboxPolicy(security("pages:write"), {
          commandRequestId: true,
          accountLock: true,
        }),
      },
      ({ requestId, page }) =>
        run("pages:write", () =>
          write("public-page-create", requestId, page, () =>
            createPageDraft(user, page),
          ),
        ),
    );
    server.registerTool(
      "update_public_page",
      {
        description:
          "Edit an owned page using its current revision. Omitted fields are preserved. Set saveAsDraft=true to save private working changes without altering the live page. Direct live edits require pages:publish and confirmLive=true after explicit user approval of the complete working content.",
        inputSchema: {
          requestId,
          pageId,
          expectedRevision: revision,
          changes: fields.partial(),
          saveAsDraft: z.boolean().optional(),
          confirmLive: z.boolean().default(false),
        },
        outputSchema: output,
        annotations: publicHints,
        _meta: withInboxPolicy(security("pages:write"), {
          commandRequestId: true,
          accountLock: true,
        }),
      },
      ({ requestId, ...input }) =>
        run("pages:write", () =>
          write("public-page-update", requestId, input, () =>
            editOwnedPage(
              user,
              input.pageId,
              input.expectedRevision,
              input.changes,
              has("pages:publish") && input.confirmLive,
              input.saveAsDraft === true,
            ),
          ),
        ),
    );
  }
  if (has("pages:write")) {
    const blockId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
    const index = z.number().int().min(0).max(40);
    const operations = z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({
            kind: z.literal("add"),
            block: pageBlockSchema,
            index: index.optional(),
          }),
          z.strictObject({
            kind: z.literal("replace"),
            block: pageBlockSchema,
          }),
          z.strictObject({ kind: z.literal("move"), blockId, index }),
          z.strictObject({ kind: z.literal("remove"), blockId }),
        ]),
      )
      .min(1)
      .max(20);
    server.registerTool(
      "edit_page_blocks",
      {
        description:
          "Atomically add, replace, move or remove page blocks. Reads the current working revision; always saves privately even for published pages. Indices are zero-based. Publish separately.",
        inputSchema: {
          requestId,
          pageId,
          expectedRevision: revision,
          operations,
        },
        outputSchema: output,
        annotations: draftHints,
        _meta: withInboxPolicy(security("pages:write"), {
          commandRequestId: true,
          accountLock: true,
        }),
      },
      ({ requestId, ...input }) =>
        run("pages:write", () =>
          write("public-page-blocks", requestId, input, async () => {
            const page = await checkedPage(
              user,
              input.pageId,
              input.expectedRevision,
            );
            const blocks = [...page.blocks];
            for (const op of input.operations) {
              const id =
                op.kind === "add" || op.kind === "replace"
                  ? op.block.id
                  : op.blockId;
              const old = blocks.findIndex((b) => b.id === id);
              if (op.kind === "add") {
                if (old !== -1)
                  throw new HttpError(409, "Block ID already exists.");
                const at = op.index ?? blocks.length;
                if (at > blocks.length)
                  throw new HttpError(400, "Block index out of range.");
                blocks.splice(at, 0, op.block);
              } else {
                if (old === -1) throw new HttpError(404, "Block not found.");
                if (op.kind === "replace") blocks[old] = op.block;
                else if (op.kind === "remove") blocks.splice(old, 1);
                else {
                  if (op.index >= blocks.length)
                    throw new HttpError(400, "Block index out of range.");
                  const [block] = blocks.splice(old, 1);
                  blocks.splice(op.index, 0, block);
                }
              }
            }
            return editOwnedPage(
              user,
              input.pageId,
              input.expectedRevision,
              { blocks },
              false,
              true,
            );
          }),
        ),
    );
  }
  if (has("pages:write") && has("files:read"))
    server.registerTool(
      "add_page_image",
      {
        description:
          "Copy a JPEG, PNG or WebP image of up to 2 MiB from the user's Files to an owned page. The file stays private, and the page keeps its own copy. By default this returns an asset ID for image and gallery blocks. With cover=true and the current revision it replaces the image at the top of the working draft and returns the page. The live page does not change until it is published.",
        inputSchema: {
          requestId,
          pageId,
          fileId: z
            .string()
            .regex(/^[A-Za-z0-9_-]+$/)
            .max(100)
            .describe("File ID from search_files or upload_file."),
          cover: z.boolean().default(false),
          expectedRevision: revision
            .optional()
            .describe("Required with cover=true."),
        },
        annotations: draftHints,
        _meta: security("pages:write"),
      },
      ({ requestId, ...input }) =>
        run("pages:write", () =>
          record("public-page-image", requestId, input, async () => {
            const image = await readPageImageFile(user, input.fileId);
            if (!input.cover)
              return {
                asset: {
                  id: await addPageAsset(user, input.pageId, image),
                  mime: image.mime,
                  size: image.bytes.length,
                },
              };
            if (!input.expectedRevision)
              throw new HttpError(400, "Send the current page revision.");
            return {
              page: await editOwnedPage(
                user,
                input.pageId,
                input.expectedRevision,
                {
                  image: `data:${image.mime};base64,${image.bytes.toString("base64")}`,
                },
                false,
                true,
              ),
            };
          }),
        ),
    );
  if (has("pages:publish")) {
    server.registerTool(
      "publish_public_page",
      {
        description:
          "Publish a reviewed draft at a specified dacho.me address, or publish working changes at its current address. Use an empty slug only for publishing homepage working changes. Confirm the exact content and address with the user first.",
        inputSchema: {
          requestId,
          pageId,
          expectedRevision: revision,
          slug: z.string().max(30),
          confirm,
        },
        outputSchema: output,
        annotations: publicHints,
        _meta: withInboxPolicy(security("pages:publish"), {
          commandRequestId: true,
          accountLock: true,
        }),
      },
      ({ requestId, ...input }) =>
        run("pages:publish", () =>
          write("public-page-publish", requestId, input, () =>
            setPagePublication(
              user,
              input.pageId,
              input.expectedRevision,
              input.slug,
            ),
          ),
        ),
    );
    server.registerTool(
      "unpublish_public_page",
      {
        description:
          "Remove the public address of an owned page while preserving its content as a draft. The site homepage cannot be unpublished. Confirm with the user first.",
        inputSchema: { requestId, pageId, expectedRevision: revision, confirm },
        outputSchema: output,
        annotations: publicHints,
        _meta: withInboxPolicy(security("pages:publish"), {
          commandRequestId: true,
          accountLock: true,
        }),
      },
      ({ requestId, ...input }) =>
        run("pages:publish", () =>
          write("public-page-unpublish", requestId, input, () =>
            setPagePublication(
              user,
              input.pageId,
              input.expectedRevision,
              null,
            ),
          ),
        ),
    );
  }
}
