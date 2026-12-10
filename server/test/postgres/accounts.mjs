import assert from "node:assert/strict";

export const host = "app.dacho.me";
export const origin = "https://" + host;
export const browser = { host, origin };
export const password = "disposable fixture password";

export async function seedAccount(pool, id, modules = {}, role = "user") {
  const { hashPassword } = await import("../../dist/src/shared/security.js");
  const email = id + "@example.test";
  await pool.query(`
    INSERT INTO identity."user" (id,name,email,"emailVerified","createdAt","updatedAt",role)
    VALUES ($1,$1,$2,true,now(),now(),$3)
  `, [id, email, role]);
  await pool.query(`
    INSERT INTO identity.account (id,"accountId","providerId","userId",password,"createdAt","updatedAt")
    VALUES ($1,$2,'credential',$2,$3,now(),now())
  `, [id + "-credential", id, await hashPassword(password)]);
  await pool.query(`
    INSERT INTO identity.user_modules (user_id,files,nutrition,weight,boostcamp,atlas,places)
    VALUES ($1,$2,$3,$4,$5,false,$6)
  `, [id, !!modules.files, !!modules.nutrition, !!modules.weight, !!modules.boostcamp, !!modules.places]);
  return email;
}

export async function signIn(app, email) {
  const result = await app.inject({
    method: "POST", url: "/auth/sign-in/email", headers: browser, payload: { email, password },
  });
  assert.equal(result.statusCode, 200, result.body);
  const cookie = result.cookies.map(({ name, value }) => name + "=" + value).join("; ");
  assert.ok(cookie);
  return { headers: { ...browser, cookie }, result };
}
