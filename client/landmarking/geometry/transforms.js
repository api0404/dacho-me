/**
 * Converts original image pixels (x right, y down) into anatomical coordinates
 * (x anterior/right, y superior). Rotation is a clockwise visual correction.
 * Profile-facing left is flipped mathematically; the source image is unchanged.
 */
export function imageToAnatomical(
  point,
  image,
  transform = {},
  view = "front",
  profileFacing = "right",
) {
  const origin = transform.origin || {
    x: image.width / 2,
    y: image.height / 2,
  };
  const radians = ((transform.rotationDegrees || 0) * Math.PI) / 180;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  let x = dx * Math.cos(radians) - dy * Math.sin(radians);
  const screenY = dx * Math.sin(radians) + dy * Math.cos(radians);
  if (transform.flipX) x *= -1;
  if (view === "profile" && profileFacing === "left") x *= -1;
  return { x, y: -screenY };
}

export function anatomicalToImage(
  point,
  image,
  transform = {},
  view = "front",
  profileFacing = "right",
) {
  const origin = transform.origin || {
    x: image.width / 2,
    y: image.height / 2,
  };
  const radians = ((transform.rotationDegrees || 0) * Math.PI) / 180;
  const direction =
    (transform.flipX ? -1 : 1) *
    (view === "profile" && profileFacing === "left" ? -1 : 1);
  const rotatedX = point.x * direction;
  const screenY = -point.y;
  const dx = rotatedX * Math.cos(radians) + screenY * Math.sin(radians);
  const dy = -rotatedX * Math.sin(radians) + screenY * Math.cos(radians);
  return { x: dx + origin.x, y: dy + origin.y };
}

export function rotationToHorizontal(a, b) {
  return (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

export function rotationToVertical(a, b) {
  return 90 - (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}
