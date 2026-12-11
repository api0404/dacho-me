// Fastify validates management JSON before typed domain handlers run.
// Domain-specific limits, ownership, and conflict rules remain in their domains.
export const mutationBodySchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    type: { type: "string" },
    size: { type: "integer", minimum: 1 },
    visibility: { type: "string" },
    expiry: { type: "string" },
    password: { type: "string" },
    fitnessCategory: {
      type: "string",
      enum: ["photo", "recording", "analysis"],
    },
    transcode: { type: "boolean" },
    keepLocation: { type: "boolean" },
    muteAudio: { type: "boolean" },
    ids: { type: "array", items: { type: "string" } },
    fileIds: { type: "array", items: { type: "string" } },
    fileId: { type: "string" },
    confirmExposure: { type: "boolean" },
    target: { type: "string" },
    slug: { type: "string" },
    maxUses: { type: "integer", minimum: 1, maximum: 100 },
    expiresIn: { type: "integer", minimum: 300, maximum: 2592000 },
    modules: {
      type: "object",
      minProperties: 1,
      additionalProperties: false,
      properties: {
        files: { type: "boolean" },
        atlas: { type: "boolean" },
        boostcamp: { type: "boolean" },
        nutrition: { type: "boolean" },
        weight: { type: "boolean" },
      },
    },
    revision: { type: "integer" },
    project: { type: "object" },
  },
};
