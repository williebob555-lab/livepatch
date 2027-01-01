/* How far the camera can be tilted by hand. It leans to the front or to the back, in radians. */
/** `pixel` and `wheel`: how far it goes for one pixel of a drag, and of the wheel. */
export const LEAN = { most: 0.85, usual: 0.5, pixel: 0.85 / 260, wheel: 0.001 };
/** Nearly straight is meant to be straight. */
const CATCH = 0.06;
export const steep = (reached: number) => (Math.abs(reached) < CATCH ? 0 : reached);
