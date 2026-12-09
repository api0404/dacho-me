import type { FastifyRequest } from "fastify";
import type { authForApp } from "../domains/identity/auth.js";
export type Session = ReturnType<typeof authForApp>["$Infer"]["Session"];
export interface Principal {
  id: string;
  name: string;
}
export type Visibility = "public" | "private" | "protected";
export interface MutationBody {
  name?: string;
  type?: string;
  size?: number;
  visibility?: Visibility;
  expiry?: string;
  password?: string;
  fitnessCategory?: string;
  transcode?: boolean;
  keepLocation?: boolean;
  muteAudio?: boolean;
  ids?: string[];
  fileIds?: string[];
  fileId?: string;
  confirmExposure?: boolean;
  target?: string;
  slug?: string;
  maxUses?: number;
  expiresIn?: number;
  modules?: { files: boolean; atlas: boolean };
}
export interface ApiRoute {
  Params: Record<string, string>;
  Querystring: Record<string, string>;
  Body: MutationBody;
}
export type ApiRequest = FastifyRequest<ApiRoute>;
export interface FileRecord {
  id: string;
  stored_name: string;
  original_name: string;
  mime: string;
  size: number;
  created_at: number;
  expires_at: number | null;
  visibility: Visibility;
  password_hash: string | null;
  user_id: string;
  poster_name: string | null;
  status: string;
  source_hash: string | null;
  source_mime: string | null;
  final_hash?: string | null;
  transcode: number;
  keep_location: number;
  mute_audio: number;
  duplicate?: boolean;
  fitness_media?: boolean;
}
export interface BundleRecord {
  id: string;
  name: string;
  created_at: number;
  expires_at: number | null;
  visibility: Visibility;
  password_hash: string | null;
  user_id: string;
}
export interface LinkRecord {
  id: string;
  name: string;
  slug: string;
  target: string;
  created_at: Date;
  expires_at: Date | null;
  user_id: string;
  access_count: string;
  last_accessed_at: Date | null;
}
export interface PendingUpload extends Omit<
  FileRecord,
  | "stored_name"
  | "size"
  | "poster_name"
  | "status"
  | "source_hash"
  | "source_mime"
> {
  fitness_category: string | null;
  temp_name: string;
  expected_size: number;
  received_size: number;
}
export interface FinalizeOptions {
  temporary: string;
  originalName: string;
  mime: string;
  size: number;
  visibility: Visibility;
  expiresAt: number | null;
  passwordHash: string | null;
  userId: string;
  transcode?: boolean;
  keepLocation?: boolean;
  muteAudio?: boolean;
}
declare module "fastify" {
  interface FastifyRequest {
    current: Session | null;
    principal: Principal | null;
  }
}
