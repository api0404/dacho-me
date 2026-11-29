import { db } from "../../../shared/database.js";
import { connection, ensureConnection, seal, unseal } from "../connection-store.js";
import { Notion } from "./client.js";

export function sealNotionToken(userId: string, token: string) {
  return seal(userId, "notion", token);
}

export function unsealNotionToken(userId: string, secret: string) {
  return unseal(userId, "notion", secret);
}

export function hasNotionConnection(userId: string) {
  return !!connection(userId)?.notion_secret;
}

export function notionTokenFor(userId: string) {
  const secret = connection(userId)?.notion_secret;
  return secret ? unsealNotionToken(userId, secret) : null;
}

export function notionFor(userId: string) {
  const token = notionTokenFor(userId);
  return token === null ? null : new Notion(token);
}

export function saveNotionToken(userId: string, token: string) {
  ensureConnection(userId);
  db.prepare("UPDATE boostcamp_connections SET notion_secret=?,last_error=NULL WHERE user_id=?")
    .run(sealNotionToken(userId, token), userId);
}

export function clearNotionToken(userId: string) {
  db.prepare("UPDATE boostcamp_connections SET notion_secret=NULL,next_run=NULL,last_error=NULL WHERE user_id=?").run(userId);
}
