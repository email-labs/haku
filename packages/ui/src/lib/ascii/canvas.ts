/** What the site's ASCII canvases share: sizing to the screen, and redrawing when they change. */

/**
 * Clears the canvas for a frame drawn in CSS pixels, at the screen's pixel density, in the
 * element's own text colour and font at `fontSize`. Returns its size in CSS pixels.
 */
export function beginFrame(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  fontSize: number,
) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = window.devicePixelRatio;
  if (canvas.width !== width * scale || canvas.height !== height * scale) {
    canvas.width = width * scale;
    canvas.height = height * scale;
  }
  const style = getComputedStyle(canvas);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = `${fontSize}px ${style.fontFamily}`;
  context.fillStyle = style.color;
  return { width, height };
}

/**
 * Calls `paint` when the canvas is resized, and when the theme class on `<html>` changes its
 * colour. Returns the function that stops watching.
 */
export function repaintOnChange(canvas: HTMLCanvasElement, paint: () => void) {
  const resize = new ResizeObserver(paint);
  resize.observe(canvas);
  const theme = new MutationObserver(paint);
  theme.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => {
    resize.disconnect();
    theme.disconnect();
  };
}
