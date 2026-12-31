/* The way through a screen. The bench and what is behind the glass of a unit are two flat worlds, and one view is
   worth the other: from the size of the glass and the piece of the inside that it shows follows, for every place and
   zoom outside, the place and zoom inside. So going in is only zooming, and nothing jumps when the inside takes over. */
import type { View } from '@livepatch/gear';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The view that shows all of this. `bar` is what is covered at the top, in pixels. */
export function whole(box: Rect, w: number, h: number, bar: number): View {
  const high = h - bar;
  const scale = Math.max(0.2, Math.min(1.5, (w - 60) / (box.w + 120), (high - 60) / (box.h + 60)));
  return { scale, x: box.x + box.w / 2 - w / 2 / scale, y: box.y + box.h / 2 - (high / 2 + bar) / scale };
}
/** The part of the inside that the glass shows: everything in it, with some air. */
export function shownBy(glass: Rect, inside: Rect, w: number, h: number, bar: number): Rect {
  const all = whole(inside, w, h, bar);
  const cover = all.scale * 0.9;
  const wide = Math.max(w, (h * glass.w) / glass.h) / cover;
  const high = (wide * glass.h) / glass.w;
  return { x: inside.x + inside.w / 2 - wide / 2, y: inside.y + inside.h / 2 - bar / 2 / cover - high / 2, w: wide, h: high };
}
/** The zoom at which the glass fills the whole window. */
export const filling = (glass: Rect, w: number, h: number) => Math.max(w / glass.w, h / glass.h);
/** The same picture, said from the inside and from the outside. */
export function inward(view: View, glass: Rect, shows: Rect): View {
  const k = glass.w / shows.w;
  return { scale: view.scale * k, x: shows.x + (view.x - glass.x) / k, y: shows.y + (view.y - glass.y) / k };
}
export function outward(view: View, glass: Rect, shows: Rect): View {
  const k = glass.w / shows.w;
  return { scale: view.scale / k, x: glass.x + (view.x - shows.x) * k, y: glass.y + (view.y - shows.y) * k };
}
/** The view at the moment when the glass fills the window, with its middle in the middle. */
export function threshold(area: Rect, w: number, h: number): View {
  const scale = filling(area, w, h);
  return { scale, x: area.x + area.w / 2 - w / 2 / scale, y: area.y + area.h / 2 - h / 2 / scale };
}
/** How near one is to the glass: 0 on the bench, 1 where it fills the window. */
export const nearness = (scale: number, full: number) => Math.max(0, Math.min(1, 1 + Math.log(scale / full) / Math.log(4.5)));

/** Zooms with the pointer as the fixed point, and draws the middle of the area to the middle of the window on the way
    to the threshold, so that the edges of the glass leave the window on all sides at once. */
export function towards(view: View, next: number, at: { x: number; y: number }, area: Rect, w: number, h: number): View {
  const full = filling(area, w, h);
  const out = { scale: next, x: view.x + at.x * (1 / view.scale - 1 / next), y: view.y + at.y * (1 / view.scale - 1 / next) };
  /** How much of the way to the middle is still to go. It is even in the picture, and nothing far away. */
  const left = (scale: number) => Math.max(0, Math.min(1, (scale < full ? 1 / scale - 1 / full : 1 / full - 1 / scale) / ((scale < full ? 3 : 0.55) / full)));
  const [a, b] = [left(view.scale), left(next)];
  const share = b < a ? b / a : 1;
  if (share === 1) return out;
  const mid = { x: area.x + area.w / 2 - w / 2 / next, y: area.y + area.h / 2 - h / 2 / next };
  return { scale: next, x: mid.x + (out.x - mid.x) * share, y: mid.y + (out.y - mid.y) * share };
}
/** Between two views, as one zoom about one point. */
export function between(a: View, b: View, scale: number): View {
  const whole_ = 1 / b.scale - 1 / a.scale;
  const t = Math.abs(whole_) < 1e-9 ? 1 : (1 / scale - 1 / a.scale) / whole_;
  return { scale, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
