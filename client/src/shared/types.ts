export type UserRole = "admin" | "user";
export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  emailVerified?: boolean;
  image?: string | null;
}
export interface ModuleGrants {
  files: boolean;
  boostcamp: boolean;
  nutrition: boolean;
  weight: boolean;
  places: boolean;
  digital_activity: boolean;
  journal?: boolean;
}
export interface AccountProfile {
  id: string;
  name: string;
  email: string;
  image: string | null;
  instagram: string;
  github: string;
  website: string;
  bio: string;
  slug: string;
  modules: ModuleGrants;
  canDelete?: boolean;
  canChangeEmail?: boolean;
}
export interface PublicProfile {
  pageType?: "profile" | "project" | "article" | "blank";
  renderedHtml?: string;
  seoTitle?: string;
  seoDescription?: string;
  introduction?: string;
  featuredTitle?: string;
  indexable?: boolean;
  links?: { label: string; url: string; pinned: boolean }[];
  featured?: { label: string; description: string; url: string }[];
  name: string;
  slug: string;
  path: string;
  bio: string;
  instagram: string;
  github: string;
  website: string;
  image: string | null;
  root: boolean;
}
export interface AdminUser {
  id: string;
  image: string | null;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
  createdAt: number;
  sessionCount: number;
  modules: ModuleGrants;
  canDelete?: boolean;
}
export interface BrowserSession {
  token: string;
  userAgent?: string | null;
  createdAt: string | number | Date;
}
export interface AuthSessionResponse {
  user: User | null;
  session?: BrowserSession | null;
}
export interface InviteRecord {
  id: string;
  use_count: number;
  max_uses: number;
  expires_at: number;
  revoked_at?: number | null;
  files: number;
  nutrition: number;
  boostcamp: number;
  places: number;
  digital_activity: number;
  journal?: number;
  weight: number;
}
export interface FileRecord {
  id: string;
  name: string;
  mime: string;
  size: number;
  visibility: "public" | "protected" | "private";
  previewable: boolean;
  url: string;
  viewUrl: string;
  mediaUrl: string;
  downloadUrl: string;
  posterUrl?: string | null;
  createdAt: number;
  expiresAt?: number | null;
}
export interface CollectionRecord {
  id: string;
  name: string;
  visibility: "public" | "protected" | "private";
  createdAt: number;
  expiresAt?: number | null;
  url: string;
  downloadUrl: string;
  files: FileRecord[];
}
export interface ShortLinkRecord {
  id: string;
  name: string;
  slug: string;
  target: string;
  url: string;
  accessCount: number;
  expiresAt?: number | null;
  lastAccessedAt?: number | null;
}
export interface ApiKeyRecord {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt?: number | null;
  revokedAt?: number | null;
}
export interface ApiErrorBody {
  code?: string;
  error?: string;
  message?: string;
}
