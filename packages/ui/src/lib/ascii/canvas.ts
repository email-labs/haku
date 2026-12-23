/** What the ASCII canvases share: sizing to the screen, moving, and redrawing when they change. */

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

/** The drawings move slowly, so 30 frames a second look smooth. */
const frameMs = 1000 / 30;

/**
 * Calls `paint` with the seconds the drawing has been moving, for as long as it is on screen, and
 * whenever it has to be redrawn. With `still` it only redraws. Returns the function that stops it.
 */
export function animate(
  canvas: HTMLCanvasElement,
  still: boolean,
  paint: (seconds: number) => void,
) {
  let seconds = 0;
  let frame = 0;
  let last: number | undefined;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    last ??= now;
    if (now - last < frameMs) return;
    // A long gap, as after a hidden tab, moves the drawing one step rather than jumping.
    seconds += Math.min(now - last, 100) / 1000;
    last = now;
    paint(seconds);
  };

  paint(seconds);
  const unwatch = repaintOnChange(canvas, () => paint(seconds));
  let screen: IntersectionObserver | undefined;
  if (!still) {
    screen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      last = undefined;
      if (entry?.isIntersecting) frame = requestAnimationFrame(tick);
    });
    screen.observe(canvas);
  }
  return () => {
    cancelAnimationFrame(frame);
    screen?.disconnect();
    unwatch();
  };
}
