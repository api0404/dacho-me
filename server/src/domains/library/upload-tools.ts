import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import type { Principal } from "../../shared/types.js";
import type { Scope } from "../integrations/oauth.js";
import { security, type RunTool } from "../integrations/tool-contract.js";
import { canStartUpload } from "./access.js";
import { getLibraryFile } from "./integration-service.js";
import {
  appendUpload,
  completedUpload,
  finishUpload,
  pendingFor,
  startUpload,
} from "./upload-sessions.js";

const maximumSize = 10 * 1024 * 1024;
// One part has to fit into the 64 KiB request limit of the MCP endpoint.
const maximumPart = 60_000;

const input = z.strictObject({
  requestId: z
    .uuid()
    .describe("Use the same ID for every part of a file and for retries."),
  name: z.string().trim().min(1).max(240).describe("Filename with extension."),
  mimeType: z
    .string()
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .max(120),
  size: z
    .number()
    .int()
    .min(1)
    .max(maximumSize)
    .describe("Size of the whole file in bytes."),
  offset: z
    .number()
    .int()
    .min(0)
    .max(maximumSize)
    .default(0)
    .describe("Position of this part in the file, in bytes."),
  content: z
    .string()
    .min(1)
    .max(maximumPart)
    .describe("This part of the file as standard base64."),
  expiry: z.enum(["permanent", "1h", "1d", "7d", "30d"]).default("permanent"),
});

function decode(content: string) {
  const bytes = Buffer.from(content, "base64");
  if (!bytes.length || bytes.toString("base64") !== content)
    throw new HttpError(400, "Send the content as standard base64.");
  return bytes;
}

async function uploadPart(
  principal: Principal,
  {
    requestId,
    name,
    mimeType,
    size,
    offset,
    content,
    expiry,
  }: z.infer<typeof input>,
) {
  const user = principal.id;
  const bytes = decode(content);
  if (offset + bytes.length > size)
    throw new HttpError(400, "This part exceeds the file size.");
  const uploadId = createHash("sha256")
    .update(user + ":" + requestId.toLowerCase())
    .digest("base64url")
    .slice(0, 32);
  const finished = async () => {
    const done = await completedUpload(uploadId, user);
    if (!done) return;
    if (done.offset !== size)
      throw new HttpError(409, "This request ID belongs to another file.");
    return {
      complete: true,
      nextOffset: null,
      file: await getLibraryFile(principal, done.file.id),
    };
  };
  let pending = await pendingFor(uploadId, user);
  if (!pending) {
    const done = await finished();
    if (done) return done;
    if (offset) throw new HttpError(409, "Start with the part at offset 0.");
    if (!canStartUpload(user))
      throw new HttpError(429, "Hourly upload limit reached.");
    await startUpload(user, { name, type: mimeType, size, expiry }, uploadId);
    pending = (await pendingFor(uploadId, user))!;
  }
  if (pending.expected_size !== size)
    throw new HttpError(409, "This request ID belongs to another file.");
  let received = pending.received_size;
  // A part that already arrived is a retry after a lost response.
  if (offset + bytes.length > received) {
    const appended = await appendUpload(
      user,
      uploadId,
      offset,
      Readable.from([bytes]),
      bytes.length,
    );
    if (appended.state === "conflict")
      throw new HttpError(409, `Continue at offset ${appended.offset}.`);
    if (appended.state === "appended") received = appended.received;
  }
  if (received < size) return { complete: false, nextOffset: received };
  const staged = await pendingFor(uploadId, user);
  if (staged) await finishUpload(staged);
  const done = await finished();
  if (!done) throw new HttpError(404, "Upload not found.");
  return done;
}

export function registerUploadTool(
  server: McpServer,
  user: Principal,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (!has("files:write")) return;
  server.registerTool(
    "upload_file",
    {
      description:
        "Upload a file of up to 10 MiB to the user's Files. It stays private; share it separately. Location data is removed from photos and videos. Send files over 45,000 bytes in parts of up to 45,000 bytes: repeat the call with the same requestId, name and size, and use nextOffset from the last result as offset.",
      inputSchema: input.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: security("files:write"),
    },
    (values) => run("files:write", () => uploadPart(user, values)),
  );
}
