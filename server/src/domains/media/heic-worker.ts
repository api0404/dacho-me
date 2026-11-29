import convert from "heic-convert";
import { parentPort, workerData } from "node:worker_threads";

try {
  const output = await convert({
    buffer: Buffer.from(workerData),
    format: "JPEG",
    quality: 0.92,
  });
  const jpeg = Uint8Array.from(output);
  parentPort!.postMessage({ jpeg }, [jpeg.buffer]);
} catch (error) {
  console.error("HEIC conversion worker failed:", error);
  parentPort!.postMessage({ error: "This HEIC image could not be decoded." });
}
