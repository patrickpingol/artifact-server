import { z } from "zod";

/*
 * What an authored page and the Review shell say to each other when the page
 * saves its own data. docs/review-mode.md documents it for page authors.
 */

/** Largest state a page can save, and largest viewer choice it can remember. */
const pageStateByteLimit = 256 * 1024;
const pageMemoryByteLimit = 4 * 1024;

function jsonTextSchema(byteLimit: number): z.ZodType<string> {
  // UTF-8 is never shorter than the string, so the cheap length check comes first.
  return z.string().max(byteLimit).refine((text) =>
    new TextEncoder().encode(text).byteLength <= byteLimit && isJson(text)
  );
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const pageRequestBase = {
  id: z.string().min(1).max(64),
  type: z.literal("artifact-page"),
  v: z.literal(1),
};

/**
 * What a reviewed page may ask of the shell. It carries the page's own data
 * and nothing that could name an artifact, project or version.
 */
export type PageRequest =
  | {type: "artifact-page"; v: 1; id: string; op: "load"}
  | {type: "artifact-page"; v: 1; id: string; op: "save"; stateJson: string}
  | {type: "artifact-page"; v: 1; id: string; op: "remember"; valueJson: string}
  | {type: "artifact-page"; v: 1; id: string; op: "handover"; valueJson: string};

export const pageRequestSchema: z.ZodType<PageRequest> = z.discriminatedUnion("op", [
  z.object({...pageRequestBase, op: z.literal("load")}).strict(),
  z.object({
    ...pageRequestBase,
    op: z.literal("save"),
    stateJson: jsonTextSchema(pageStateByteLimit),
  }).strict(),
  z.object({
    ...pageRequestBase,
    op: z.literal("remember"),
    valueJson: jsonTextSchema(pageMemoryByteLimit),
  }).strict(),
  z.object({
    ...pageRequestBase,
    op: z.literal("handover"),
    valueJson: jsonTextSchema(pageStateByteLimit),
  }).strict(),
]);

const pageResultSchema = z.discriminatedUnion("status", [
  z.object({
    canSave: z.boolean(),
    /** What the page this one replaced handed over, or null. */
    handoverJson: z.string().nullable(),
    rememberedJson: z.string().nullable(),
    status: z.literal("ready"),
  }).strict(),
  z.object({status: z.literal("remembered")}).strict(),
  z.object({status: z.literal("saved"), versionNumber: z.number().int().positive()}).strict(),
  z.object({stateJson: z.string(), status: z.literal("conflict")}).strict(),
  z.object({
    reason: z.enum(["declined", "not_allowed", "past_version", "unsupported"]),
    status: z.literal("refused"),
  }).strict(),
  z.object({message: z.string(), status: z.literal("failed")}).strict(),
]);

export type PageResult = z.infer<typeof pageResultSchema>;

export const pageReplySchema = z.object({
  id: pageRequestBase.id,
  result: pageResultSchema,
  type: z.literal("artifact-page-reply"),
  v: z.literal(1),
}).strict();

export type PageReply = z.infer<typeof pageReplySchema>;

/** Tells a page that a new version is about to replace it. */
export const pageUpdateNotice = {type: "artifact-page-update", v: 1} as const;
