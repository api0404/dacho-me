import type { FastifyReply, FastifyRequest } from "fastify";
import QRCode from "qrcode";

export const serveQr = async (
  request: FastifyRequest,
  response: FastifyReply,
  value: string,
  name: string,
) => {
  const png = await QRCode.toBuffer(value, {
    type: "png",
    width: 512,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0f1011ff", light: "#ffffffff" },
  });
  const disposition =
    new URL(request.url, "http://localhost").searchParams.get("download") ===
    "1"
      ? `attachment; filename="${name.replace(/[^a-z0-9_-]/gi, "_")}.png"`
      : "inline";
  response.code(200).headers({
    "Content-Type": "image/png",
    "Content-Length": png.length,
    "Content-Disposition": disposition,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") response.send();
  else response.send(png);
  return response;
};
