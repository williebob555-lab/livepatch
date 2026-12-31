/* Knobs, faders and the points on a screen catch lightly at 0, like the notch of a real pan knob. The hand goes a little
   way in which the value stays at 0. After that the value catches up, so that the control is under the hand again. Every
   value can be reached, nothing jumps, and a quick hand hardly notices. `hand` and `travel` are both from 0 to 1. */
import type { Param } from '@livepatch/protocol';

/** How far a hand goes on each side of 0 before it lets go, in pixels of the screen, and the most in travels. */
const HOLD = 4;
const MOST = 0.04;
/** After this many times that way the value has caught up. */
const REACH = 3;
const RATE = REACH / (REACH - 1);

/** Whether this goes both ways from 0. Where 0 is at an end, the end holds it already. */
export const twoWay = (spec: Param) => spec.min < 0 && spec.max > 0;
/** The width of the notch where the whole travel is this many pixels long. */
export const notch = (pixels: number) => Math.min(MOST, HOLD / pixels);
/** Where the control stands for a hand here. */
export function caught(hand: number, zero: number, wide: number): number {
  const [off, way] = [Math.abs(hand - zero), Math.sign(hand - zero)];
  // A pointer comes to the edge of the notch only by a hair.
  return off <= wide + 1e-4 ? zero : off < REACH * wide ? zero + way * (off - wide) * RATE : hand;
}
/** The place of the hand for a control that stands here. */
export function freed(travel: number, zero: number, wide: number): number {
  const [off, way] = [Math.abs(travel - zero), Math.sign(travel - zero)];
  return off < 1e-9 ? zero : off < REACH * wide ? zero + way * (off / RATE + wide) : travel;
}
