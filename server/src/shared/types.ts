import type { FastifyRequest } from "fastify";
import type { auth } from "../domains/identity/auth.js";
export type Session = typeof auth.$Infer.Session;
export interface Principal {
  id: string;
  name: string;
}
export type Visibility = "public" | "private" | "protected";
export type View = "front" | "profile";
export interface ProjectView {
  view: View;
  image: { filename: string; width: number; height: number };
  landmarks: Record<string, { x: number; y: number }>;
  [key: string]: unknown;
}
export interface ProjectDocument {
  schemaVersion: 2;
  measurementSpec: { schema: "dacho-faceiq-landmarking-spec"; version: 1 };
  activeView: View;
  views: Record<string, ProjectView>;
  [key: string]: unknown;
}
export interface MutationBody {
  name?: string;
  type?: string;
  size?: number;
  visibility?: Visibility;
  expiry?: string;
  password?: string;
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
  revision?: number;
  project?: ProjectDocument;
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
  created_at: number;
  expires_at: number | null;
  user_id: string;
  access_count: number;
  last_accessed_at: number | null;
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
  temp_name: string;
  expected_size: number;
  received_size: number;
}
export interface ProjectImageRecord {
  project_id: string;
  view: View;
  image_name: string;
  image_original_name: string;
  image_mime: string;
  image_size: number;
  image_width: number;
  image_height: number;
}
export interface ProjectRecord extends Omit<
  ProjectImageRecord,
  "project_id" | "view"
> {
  id: string;
  slug: string;
  name: string;
  project_json: string;
  revision: number;
  created_at: number;
  updated_at: number;
  user_id: string;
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
