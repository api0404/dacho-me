import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";

const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { initializeIdentitySchema } = await import(build + "/src/domains/identity/schema.js");

test("module migration retains existing grants and preserves previous access for existing accounts and invites", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`CREATE TABLE user (
      id TEXT PRIMARY KEY, name TEXT, email TEXT, emailVerified INTEGER, createdAt INTEGER, updatedAt INTEGER, role TEXT
    );
    CREATE TABLE user_modules (user_id TEXT PRIMARY KEY, files INTEGER, atlas INTEGER);
    INSERT INTO user VALUES ('member','Member','a@example.test',1,0,0,'user');
    INSERT INTO user VALUES ('without','Other','b@example.test',1,0,0,'user');
    INSERT INTO user_modules VALUES ('member',1,0);
    CREATE TABLE invites (id TEXT PRIMARY KEY, token_hash TEXT, files INTEGER, atlas INTEGER);
    INSERT INTO invites VALUES ('legacy','hash',0,1);`);
    initializeIdentitySchema(db);
    assert.deepEqual(db.prepare("SELECT files,atlas,boostcamp,nutrition FROM user_modules WHERE user_id='member'").get(),
      { files: 1, atlas: 0, boostcamp: 1, nutrition: 1 });
    assert.deepEqual(db.prepare("SELECT files,atlas,boostcamp,nutrition FROM user_modules WHERE user_id='without'").get(),
      { files: 0, atlas: 0, boostcamp: 1, nutrition: 1 });
    assert.deepEqual(db.prepare("SELECT files,atlas,boostcamp,nutrition FROM invites WHERE id='legacy'").get(),
      { files: 0, atlas: 1, boostcamp: 1, nutrition: 1 });
    db.exec("UPDATE user_modules SET nutrition=0 WHERE user_id='member'");
    initializeIdentitySchema(db);
    assert.equal(db.prepare("SELECT nutrition FROM user_modules WHERE user_id='member'").get().nutrition, 0);
  } finally { db.close(); }
});
