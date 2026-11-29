export const imageToNormalized = (point, image) => ({
  x: point.x / image.width,
  y: point.y / image.height,
});

export const normalizedToImage = (point, image) => ({
  x: point.x * image.width,
  y: point.y * image.height,
});

export const imageToViewport = (point, view) => ({
  x: point.x * view.scale + view.offsetX,
  y: point.y * view.scale + view.offsetY,
});

export const viewportToImage = (point, view) => ({
  x: (point.x - view.offsetX) / view.scale,
  y: (point.y - view.offsetY) / view.scale,
});

export const clampToImage = (point, image) => ({
  x: Math.max(0, Math.min(image.width, point.x)),
  y: Math.max(0, Math.min(image.height, point.y)),
});
