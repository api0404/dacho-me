import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { SchoolError } from "./model.js";

export type HttpResult = { status: number; cookies: string[]; body: string };
export type Http = (
  url: URL,
  options?: { headers?: Record<string, string>; json?: unknown },
) => Promise<HttpResult>;

const internal = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  internal.addSubnet(network, prefix, "ipv4");
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
export const publicAddress = (address: string, family: number) =>
  family === 6
    ? publicV6.check(address, "ipv6")
    : !internal.check(address, "ipv4");

// Checked on the address actually used, so DNS cannot point a school URL at
// this server or its network.
const guardedLookup: LookupFunction = (hostname, options, callback) =>
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const allowed = addresses.filter((a) => publicAddress(a.address, a.family));
    const first = allowed[0];
    if (!first) return callback(new Error("Address not allowed"), "", 0);
    if (options.all) callback(null, allowed);
    else callback(null, first.address, first.family);
  });

const limit = 5 * 1024 * 1024;
export const http: Http = (url, options = {}) =>
  new Promise<HttpResult>((resolve, reject) => {
    if (url.protocol !== "https:" || isIP(url.hostname.replace(/[[\]]/g, "")))
      throw new Error("Address not allowed");
    const body =
      options.json === undefined ? undefined : JSON.stringify(options.json);
    const call = request(
      url,
      {
        method: body === undefined ? "GET" : "POST",
        lookup: guardedLookup,
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: "*/*",
          "User-Agent": "Mozilla/5.0",
          ...(body === undefined
            ? {}
            : {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
              }),
          ...options.headers,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) call.destroy(new Error("Response too large"));
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            cookies: response.headers["set-cookie"] ?? [],
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    call.on("error", reject);
    call.end(body);
    // Never surface the cause: it can contain a URL with a private token.
  }).catch(() => {
    throw new SchoolError("unavailable", "The school server did not respond.");
  });
